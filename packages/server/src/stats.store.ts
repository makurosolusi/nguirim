import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { SenderReport, StatsResponse } from "@nguirim/shared";
import type { Clock } from "./ratelimit.service.ts";

const SALT_BYTES = 16;
const BOT_UA = /bot|crawl|spider|preview|monitor/i;
const MS_PER_S = 1000;

/** Counters that survive restarts; "today" fields belong to `day` (UTC). */
interface Persisted {
  since: string;
  day: string;
  visitors: { total: number; today: number };
  pageViews: { total: number; today: number };
  transfers: { total: number; today: number; files: number; text: number; failed: number };
  transport: { lan: number; ws: number; http: number };
  bytes: { total: number; today: number; lan: number; relay: number };
  /** Sum of bytes and ms of completed transfers; avg speed = bytes / ms. */
  timed: { bytes: number; ms: number; maxBps: number };
  wrongCodesBlocked: number;
}

function fresh(now: number): Persisted {
  return {
    since: new Date(now).toISOString(),
    day: dayOf(now),
    visitors: { total: 0, today: 0 },
    pageViews: { total: 0, today: 0 },
    transfers: { total: 0, today: 0, files: 0, text: 0, failed: 0 },
    transport: { lan: 0, ws: 0, http: 0 },
    bytes: { total: 0, today: 0, lan: 0, relay: 0 },
    timed: { bytes: 0, ms: 0, maxBps: 0 },
    wrongCodesBlocked: 0,
  };
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Aggregate relay counters: in memory, optionally persisted to one JSON file. Stores no IP, UA, code or name. */
export class StatsStore {
  private d: Persisted;
  private salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  private seen = new Set<string>();
  private dirty = false;
  private startedAt: number;

  constructor(
    private now: Clock = Date.now,
    private file: string | null = null,
  ) {
    this.startedAt = now();
    this.d = this.load() ?? fresh(this.startedAt);
  }

  /** Counts a landing-page view and, once per day per client, a unique visitor. HEAD and bots are skipped. */
  pageView(method: string, ip: string | undefined, userAgent: string | null): void {
    if (method !== "GET" || BOT_UA.test(userAgent ?? "")) return;
    this.roll();
    this.d.pageViews.total++;
    this.d.pageViews.today++;
    const key = createHash("sha256")
      .update(this.salt)
      .update(`${ip ?? ""}\n${userAgent ?? ""}`)
      .digest("base64");
    if (!this.seen.has(key)) {
      this.seen.add(key);
      this.d.visitors.total++;
      this.d.visitors.today++;
    }
    this.dirty = true;
  }

  /** Adds bytes the relay forwarded (WebSocket frames or HTTP chunks). */
  relayed(bytes: number): void {
    this.roll();
    this.d.bytes.relay += bytes;
    this.d.bytes.total += bytes;
    this.d.bytes.today += bytes;
    this.dirty = true;
  }

  /** A wrong-code abort was seen in a mailbox. */
  wrongCode(): void {
    this.d.wrongCodesBlocked++;
    this.dirty = true;
  }

  /** A transfer ended; `report` is null for old clients that sent none (counted as completed). */
  transferEnded(report: SenderReport | null): void {
    this.roll();
    const t = this.d.transfers;
    this.dirty = true;
    if (report?.ok === false) {
      t.failed++;
      return;
    }
    t.total++;
    t.today++;
    if (!report) return;
    t[report.kind]++;
    this.d.transport[report.via]++;
    if (report.via === "lan") {
      this.d.bytes.lan += report.bytes;
      this.d.bytes.total += report.bytes;
      this.d.bytes.today += report.bytes;
    }
    if (report.durationMs > 0) {
      this.d.timed.bytes += report.bytes;
      this.d.timed.ms += report.durationMs;
      const bps = (report.bytes * MS_PER_S) / report.durationMs;
      this.d.timed.maxBps = Math.max(this.d.timed.maxBps, Math.round(bps));
    }
  }

  /** A joined room vanished without a completed transfer. */
  transferFailed(): void {
    this.d.transfers.failed++;
    this.dirty = true;
  }

  /** The public snapshot served by GET /v1/stats. */
  snapshot(activeRooms: number): StatsResponse {
    this.roll();
    const { d } = this;
    const avgBps = d.timed.ms > 0 ? Math.round((d.timed.bytes * MS_PER_S) / d.timed.ms) : 0;
    return {
      since: d.since,
      uptimeSec: Math.floor((this.now() - this.startedAt) / MS_PER_S),
      visitors: { ...d.visitors },
      pageViews: { ...d.pageViews },
      transfers: { ...d.transfers },
      transport: { ...d.transport },
      bytes: { ...d.bytes },
      speed: { avgBps, maxBps: d.timed.maxBps },
      wrongCodesBlocked: d.wrongCodesBlocked,
      activeRooms,
    };
  }

  /** Writes the counters if they changed (temp file + rename, so a crash never leaves half a file). */
  flush(): void {
    if (!this.file || !this.dirty) return;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.d));
    renameSync(tmp, this.file);
    this.dirty = false;
  }

  /** At UTC midnight: reset the "today" figures and forget today's visitors (and their salt). */
  private roll(): void {
    const day = dayOf(this.now());
    if (day === this.d.day) return;
    this.d.day = day;
    this.d.visitors.today = 0;
    this.d.pageViews.today = 0;
    this.d.transfers.today = 0;
    this.d.bytes.today = 0;
    this.salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    this.seen.clear();
    this.dirty = true;
  }

  private load(): Persisted | null {
    if (!this.file || !existsSync(this.file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.file, "utf8")) as Persisted;
      if (typeof parsed.since !== "string" || typeof parsed.visitors?.total !== "number") {
        throw new Error("unexpected shape");
      }
      return { ...fresh(this.startedAt), ...parsed };
    } catch (cause) {
      renameSync(this.file, `${this.file}.bad`);
      console.warn(`stats file ${this.file} was unreadable (${String(cause)}); starting fresh`);
      return null;
    }
  }
}

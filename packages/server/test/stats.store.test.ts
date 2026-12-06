import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StatsStore } from "../src/stats.store.ts";

const DAY_MS = 86_400_000;
const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmpFile = () => {
  const dir = mkdtempSync(join(tmpdir(), "nguirim-stats-"));
  dirs.push(dir);
  return join(dir, "stats.json");
};
const done = (over = {}) =>
  ({ ok: true, kind: "files", via: "lan", bytes: 1000, durationMs: 500, ...over }) as const;

describe("StatsStore counters", () => {
  test("counts transfers by kind, transport and bytes; lan bytes come from the report", () => {
    const s = new StatsStore(() => T0);
    s.transferEnded(done());
    s.transferEnded(done({ kind: "text", via: "ws", bytes: 10, durationMs: 0 }));
    s.relayed(2000);
    s.transferEnded({ ok: false });
    s.transferEnded(null);
    const x = s.snapshot(3);
    expect(x.transfers).toEqual({ total: 3, today: 3, files: 1, text: 1, failed: 1 });
    expect(x.transport).toEqual({ lan: 1, ws: 1, http: 0 });
    expect(x.bytes).toEqual({ total: 3000, today: 3000, lan: 1000, relay: 2000 });
    expect(x.speed).toEqual({ avgBps: 2000, maxBps: 2000 });
    expect(x.activeRooms).toBe(3);
  });

  test("wrong codes and expired joined rooms are counted", () => {
    const s = new StatsStore(() => T0);
    s.wrongCode();
    s.transferFailed();
    const x = s.snapshot(0);
    expect(x.wrongCodesBlocked).toBe(1);
    expect(x.transfers.failed).toBe(1);
  });

  test("visitors are unique per day, bots and HEAD are skipped, page views all count", () => {
    const clock = { t: T0 };
    const s = new StatsStore(() => clock.t);
    s.pageView("GET", "1.1.1.1", "Mozilla");
    s.pageView("GET", "1.1.1.1", "Mozilla");
    s.pageView("GET", "2.2.2.2", "Mozilla");
    s.pageView("GET", "3.3.3.3", "Googlebot/2.1");
    s.pageView("GET", "3.3.3.3", "Slack-LinkPreview");
    s.pageView("HEAD", "4.4.4.4", "Mozilla");
    expect(s.snapshot(0).visitors).toEqual({ total: 2, today: 2 });
    expect(s.snapshot(0).pageViews).toEqual({ total: 3, today: 3 });
    clock.t += DAY_MS;
    s.pageView("GET", "1.1.1.1", "Mozilla");
    const x = s.snapshot(0);
    expect(x.visitors).toEqual({ total: 3, today: 1 });
    expect(x.pageViews).toEqual({ total: 4, today: 1 });
  });

  test("today figures roll over at UTC midnight, totals stay", () => {
    const clock = { t: Date.UTC(2026, 11, 6, 23, 59, 59) };
    const s = new StatsStore(() => clock.t);
    s.transferEnded(done());
    expect(s.snapshot(0).transfers.today).toBe(1);
    clock.t += 2000;
    const x = s.snapshot(0);
    expect(x.transfers).toMatchObject({ total: 1, today: 0 });
    expect(x.bytes).toMatchObject({ total: 1000, today: 0 });
  });

  test("snapshot holds no visitor identity", () => {
    const s = new StatsStore(() => T0);
    s.pageView("GET", "9.9.9.9", "SecretAgent");
    const text = JSON.stringify(s.snapshot(0));
    expect(text).not.toContain("9.9.9.9");
    expect(text).not.toContain("SecretAgent");
  });
});

describe("StatsStore persistence", () => {
  test("flush and reload round-trips the counters; unchanged stores write nothing", () => {
    const file = tmpFile();
    const a = new StatsStore(() => T0, file);
    a.flush();
    expect(existsSync(file)).toBe(false);
    a.transferEnded(done());
    a.pageView("GET", "1.1.1.1", "Mozilla");
    a.flush();
    expect(existsSync(`${file}.tmp`)).toBe(false);
    const b = new StatsStore(() => T0 + 5000, file);
    expect(b.snapshot(0)).toMatchObject({
      since: a.snapshot(0).since,
      transfers: { total: 1, today: 1 },
      visitors: { total: 1, today: 1 },
      uptimeSec: 0,
    });
  });

  test("a reload on a later day resets only the today figures", () => {
    const file = tmpFile();
    const a = new StatsStore(() => T0, file);
    a.transferEnded(done());
    a.flush();
    const b = new StatsStore(() => T0 + DAY_MS, file);
    expect(b.snapshot(0).transfers).toMatchObject({ total: 1, today: 0 });
  });

  test("a corrupt file moves to .bad and the store starts fresh", () => {
    const file = tmpFile();
    writeFileSync(file, "{not json");
    const s = new StatsStore(() => T0, file);
    expect(s.snapshot(0).transfers.total).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(readFileSync(`${file}.bad`, "utf8")).toBe("{not json");
  });
});

// Live relay figures (sections/Live.tsx and the hero strip). Both are prerendered hidden and only
// revealed after /v1/stats answers with the expected shape, so the static page never shows zeros.
import {
  formatBytes,
  formatCount,
  formatDate,
  formatDuration,
  formatPercent,
  formatSpeed,
} from "./stats.format.ts";

const ENDPOINT = "/v1/stats";
const REFRESH_MS = 30_000;
const COUNT_UP_MS = 1200;

/** Response of GET /v1/stats (PLAN/stats.md, "Public endpoint"). */
export interface Stats {
  since: string;
  uptimeSec: number;
  visitors: { total: number; today: number };
  pageViews: { total: number; today: number };
  transfers: { total: number; today: number; files: number; text: number; failed: number };
  transport: { lan: number; ws: number; http: number };
  bytes: { total: number; today: number; lan: number; relay: number };
  speed: { avgBps: number; maxBps: number };
  wrongCodesBlocked: number;
  activeRooms: number;
}

const GROUPS = {
  visitors: ["total", "today"],
  pageViews: ["total", "today"],
  transfers: ["total", "today", "files", "text", "failed"],
  transport: ["lan", "ws", "http"],
  bytes: ["total", "today", "lan", "relay"],
  speed: ["avgBps", "maxBps"],
} as const;
const COUNTERS = ["uptimeSec", "wrongCodesBlocked", "activeRooms"] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isCounter = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** The response if it has every field the page shows (non-negative numbers, a valid date), else null. */
export function parseStats(v: unknown): Stats | null {
  if (!isObject(v) || typeof v.since !== "string" || Number.isNaN(Date.parse(v.since))) return null;
  if (!COUNTERS.every((k) => isCounter(v[k]))) return null;
  for (const [group, keys] of Object.entries(GROUPS)) {
    const g = v[group];
    if (!isObject(g) || !keys.every((k) => isCounter(g[k]))) return null;
  }
  return v as unknown as Stats;
}

interface Figure {
  get: (s: Stats) => number;
  format: (n: number) => string;
  /** Not counted up (dates). */
  still?: true;
}

const lanShare = (s: Stats) => {
  const sum = s.transport.lan + s.transport.ws + s.transport.http;
  return sum === 0 ? Number.NaN : s.transport.lan / sum;
};

/** Every `data-stat` / `data-bar` key used in the markup. */
export const FIGURES: Record<string, Figure> = {
  transfers: { get: (s) => s.transfers.total, format: formatCount },
  transfersToday: { get: (s) => s.transfers.today, format: formatCount },
  files: { get: (s) => s.transfers.files, format: formatCount },
  texts: { get: (s) => s.transfers.text, format: formatCount },
  bytes: { get: (s) => s.bytes.total, format: formatBytes },
  bytesToday: { get: (s) => s.bytes.today, format: formatBytes },
  visitors: { get: (s) => s.visitors.total, format: formatCount },
  visitorsToday: { get: (s) => s.visitors.today, format: formatCount },
  lanShare: { get: lanShare, format: formatPercent },
  wrongCodes: { get: (s) => s.wrongCodesBlocked, format: formatCount },
  uptime: { get: (s) => s.uptimeSec, format: formatDuration },
  since: { get: (s) => Date.parse(s.since), format: formatDate, still: true },
  avgSpeed: { get: (s) => s.speed.avgBps, format: formatSpeed },
  maxSpeed: { get: (s) => s.speed.maxBps, format: formatSpeed },
  activeRooms: { get: (s) => s.activeRooms, format: formatCount },
};

const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** Latest animation per root; a newer render cancels the older one. */
const runs = new WeakMap<HTMLElement, number>();

/**
 * Writes the figures of one root. Screen readers get the final text at once (hidden span); the
 * visible number counts up from its last value, but only once the root has been seen.
 */
function render(root: HTMLElement, s: Stats, animate: boolean): void {
  const tweens: { el: HTMLElement; f: Figure; from: number; to: number }[] = [];
  for (const el of root.querySelectorAll<HTMLElement>("[data-stat]")) {
    const f = FIGURES[el.dataset.stat ?? ""];
    const [shown, spoken] = el.children;
    if (!f || !(shown instanceof HTMLElement) || !spoken) continue;
    const to = f.get(s);
    spoken.textContent = f.format(to);
    if (!animate && root.dataset.seen === undefined) continue;
    const from = Number(el.dataset.value ?? 0);
    el.dataset.value = String(to);
    if (!animate || f.still || !Number.isFinite(to) || !Number.isFinite(from) || from === to) {
      shown.textContent = f.format(to);
    } else tweens.push({ el: shown, f, from, to });
  }
  if (root.dataset.seen !== undefined || !animate) {
    for (const bar of root.querySelectorAll<HTMLElement>("[data-bar]")) {
      const ratio = FIGURES[bar.dataset.bar ?? ""]?.get(s) ?? Number.NaN;
      bar.style.width = `${Number.isFinite(ratio) ? Math.round(ratio * 100) : 0}%`;
    }
  }
  if (tweens.length === 0) return;
  const run = (runs.get(root) ?? 0) + 1;
  runs.set(root, run);
  const start = performance.now();
  const frame = (now: number) => {
    if (runs.get(root) !== run) return;
    const t = Math.min(1, (now - start) / COUNT_UP_MS);
    for (const { el, f, from, to } of tweens)
      el.textContent = f.format(from + (to - from) * easeOut(t));
    if (t < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Fetches the stats on load and every 30 s while the page is visible. */
export function initStats(): void {
  const roots = [...document.querySelectorAll<HTMLElement>("[data-stats]")];
  if (roots.length === 0) return;
  const animate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let latest: Stats | undefined;
  let ctrl: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  // Count up the first time each root scrolls into view.
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting || !(e.target instanceof HTMLElement)) continue;
      io.unobserve(e.target);
      e.target.dataset.seen = "";
      if (latest) render(e.target, latest, animate);
    }
  });

  const load = async () => {
    ctrl?.abort();
    ctrl = new AbortController();
    try {
      const res = await fetch(ENDPOINT, {
        signal: ctrl.signal,
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const s = parseStats(await res.json());
      if (!s) throw new Error("unexpected response shape");
      const first = !latest;
      latest = s;
      for (const root of roots) {
        render(root, s, animate);
        root.hidden = false;
        if (first && animate) io.observe(root);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Hidden stays hidden; once shown, the last good figures stay up.
      console.warn(`live stats: GET ${ENDPOINT} failed:`, err);
    }
  };

  const start = () => {
    void load();
    timer = setInterval(load, REFRESH_MS);
  };
  const stop = () => {
    clearInterval(timer);
    ctrl?.abort();
  };
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  if (!document.hidden) start();
}

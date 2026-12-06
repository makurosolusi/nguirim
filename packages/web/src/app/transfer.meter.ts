// Transfer speed, ETA and duration from progress events (pure; the view formats what it returns).
import { formatBytes } from "./view.ts";

/** "4.2 MB/s". */
export const formatSpeed = (bytesPerSecond: number) => `${formatBytes(bytesPerSecond)}/s`;

/** "<1s", "12s", "3m 05s", "1h 02m". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "<1s";
  if (s < 60) return `${s}s`;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}

/** What the progress line shows at one moment. */
export interface Reading {
  fraction: number;
  /** Average bytes/s since the first progress event; 0 until there is a measurable interval. */
  speed: number;
  /** Milliseconds left at the current speed; null while the speed is unknown. */
  etaMs: number | null;
}

/** Below this much elapsed time the average speed is noise. */
const MIN_SAMPLE_MS = 250;

/**
 * Average-speed meter. ponytail: average since start, not a moving window; a stall after a
 * fast start shows an optimistic ETA. Switch to an EMA if that matters.
 */
export function createMeter(now: () => number = Date.now) {
  let start = -1;
  let last = { bytes: 0, total: 0, at: 0 };
  return {
    /** Record a progress event and return the reading. */
    update(bytes: number, total: number): Reading {
      const t = now();
      if (start < 0) start = t;
      last = { bytes, total, at: t };
      const elapsed = t - start;
      const speed = elapsed >= MIN_SAMPLE_MS ? (bytes * 1000) / elapsed : 0;
      const left = Math.max(0, total - bytes);
      return {
        fraction: total ? Math.min(1, bytes / total) : 1,
        speed,
        etaMs: speed > 0 ? (left * 1000) / speed : null,
      };
    },
    /** Totals for the done screen: bytes, elapsed ms and average speed. */
    summary(): { bytes: number; ms: number; speed: number } {
      const ms = start < 0 ? 0 : Math.max(0, last.at - start);
      return { bytes: last.bytes, ms, speed: ms > 0 ? (last.bytes * 1000) / ms : 0 };
    },
  };
}

/** One meter instance. */
export type Meter = ReturnType<typeof createMeter>;

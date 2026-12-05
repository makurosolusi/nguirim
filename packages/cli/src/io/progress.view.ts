import { formatBytes } from "./format.view.ts";

const THROTTLE_MS = 100;
const WIDTH = 60;

export interface ProgressView {
  update(bytes: number, total: number): void;
  /** Erases the progress line so the next message starts clean. */
  finish(): void;
}

/**
 * Single updating progress line (plain text, no colour or escape codes, so NO_COLOR is moot).
 * Does nothing unless `enabled` (stderr is a TTY and not --quiet); throttled to ~10 renders/s.
 */
export function createProgress(
  enabled: boolean,
  write: (s: string) => void,
  now: () => number = Date.now,
): ProgressView {
  let start = 0;
  let last = Number.NEGATIVE_INFINITY;
  let shown = false;
  return {
    update(bytes, total) {
      if (!enabled) return;
      const t = now();
      if (!shown) start = t;
      if (shown && t - last < THROTTLE_MS && bytes < total) return;
      last = t;
      shown = true;
      const pct = total > 0 ? Math.floor((bytes / total) * 100) : 100;
      const speed = t > start ? `  ${formatBytes((bytes * 1000) / (t - start))}/s` : "";
      write(`\r${`${pct}%  ${formatBytes(bytes)} / ${formatBytes(total)}${speed}`.padEnd(WIDTH)}`);
    },
    finish() {
      if (shown) write(`\r${" ".repeat(WIDTH)}\r`);
      shown = false;
    },
  };
}

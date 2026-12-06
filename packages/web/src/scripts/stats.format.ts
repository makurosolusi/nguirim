// Pure formatters for the live relay figures (scripts/stats.ts). Same byte units as the CLI.
const UNITS = ["B", "KB", "MB", "GB", "TB"];
const STEP = 1024;
/** Below this, counts are written in full ("9,876"); above, compact ("12.3K"). */
const COMPACT_FROM = 10_000;
const DASH = "—";

const full = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** "1.2 MB"; whole numbers below 1 KB. */
export function formatBytes(n: number): string {
  let v = n;
  let i = 0;
  while (v >= STEP && i < UNITS.length - 1) {
    v /= STEP;
    i++;
  }
  return `${i === 0 ? Math.round(v) : v.toFixed(1)} ${UNITS[i]}`;
}

/** "12.5 MB/s". */
export function formatSpeed(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`;
}

/** "9,876" or "12.3K". */
export function formatCount(n: number): string {
  return n < COMPACT_FROM ? full.format(Math.round(n)) : compact.format(n);
}

/** Ratio 0..1 as "45%"; a dash when there is nothing to divide (NaN). */
export function formatPercent(ratio: number): string {
  return Number.isFinite(ratio) ? `${Math.round(ratio * 100)}%` : DASH;
}

/** Two most significant units: "3d 4h", "4h 12m", "12m", "45s". */
export function formatDuration(totalSec: number): string {
  const s = Math.floor(totalSec);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

/** "Dec 6, 2026" (UTC, so every visitor sees the same day). */
export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];
const STEP = 1024;

/** "1.2 MB"; whole numbers below 1 KB. */
export function formatBytes(n: number): string {
  let v = n;
  let i = 0;
  while (v >= STEP && i < UNITS.length - 1) {
    v /= STEP;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(1)} ${UNITS[i]}`;
}

/** "3 files" / "1 file". */
export function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

const VIA_LABEL = { lan: "LAN", ws: "relay", http: "relay" } as const;

/** Human label of a transport ("LAN" or "relay"). */
export function viaLabel(via: keyof typeof VIA_LABEL): string {
  return VIA_LABEL[via];
}

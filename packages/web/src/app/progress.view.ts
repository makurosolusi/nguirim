// Progress line and done summary for both halves: transport badge, bar, percent, speed, ETA.
import type { TransferEvent } from "@nguirim/core";
import { createMeter, formatDuration, formatSpeed } from "./transfer.meter.ts";
import { formatBytes, setProgress, setText } from "./view.ts";

/** Badge label and tooltip per transport rung. */
export const TRANSPORT = {
  lan: {
    label: "Direct · LAN",
    tip: "Both devices are on the same network: data goes straight across and never leaves it.",
  },
  ws: {
    label: "Relay · WebSocket",
    tip: "Different networks: encrypted data streams through the relay, which cannot read it.",
  },
  http: {
    label: "Relay · HTTP",
    tip: "WebSockets are blocked here, so encrypted chunks travel as plain HTTP requests.",
  },
} as const;

/** One transfer's progress UI; create a fresh one per transfer. */
export function createProgressView() {
  let meter = createMeter();
  let via: keyof typeof TRANSPORT | null = null;
  return {
    onEvent(e: TransferEvent): void {
      if (e.type === "transport") {
        via = e.via;
        meter = createMeter();
        setText("transport", TRANSPORT[e.via].label);
        setText("transport-tip", TRANSPORT[e.via].tip);
        setProgress(0);
        setText("percent", "0%");
        setText("progress-text", "");
        setText("speed", "—");
        setText("eta", "Estimating…");
      } else if (e.type === "progress") {
        const r = meter.update(e.bytes, e.total);
        setProgress(r.fraction);
        setText("percent", `${Math.floor(r.fraction * 100)}%`);
        setText("progress-text", `${formatBytes(e.bytes)} of ${formatBytes(e.total)}`);
        setText("speed", r.speed ? formatSpeed(r.speed) : "—");
        let eta = "Estimating…";
        if (r.fraction >= 1) eta = "Finishing…";
        else if (r.etaMs !== null) eta = formatDuration(r.etaMs);
        setText("eta", eta);
      }
    },
    /** Fill the `${prefix}-sum-*` rows of a done screen. */
    summary(prefix: "send" | "receive", what: string, size: number): void {
      const s = meter.summary();
      setText(`${prefix}-sum-what`, what);
      setText(`${prefix}-sum-size`, formatBytes(size));
      setText(`${prefix}-sum-time`, formatDuration(s.ms));
      setText(`${prefix}-sum-speed`, s.speed ? formatSpeed(s.speed) : "—");
      setText(`${prefix}-sum-route`, via ? TRANSPORT[via].label : "—");
    },
  };
}

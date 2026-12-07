// Progress line and done summary for both halves: transport badge, bar, percent, speed, ETA.
import type { TransferEvent } from "@nguirim/core";
import { createMeter, formatDuration, formatSpeed } from "./transfer.meter.ts";
import { formatBytes, setProgress, setText } from "./view.ts";

/** Badge label and tooltip per transport; a browser only gets the relay ones, the desktop app also `lan`. */
export const TRANSPORT = {
  lan: {
    label: "Local network",
    tip: "Direct on your local network; nothing goes through the relay.",
  },
  ws: {
    label: "Relay · WebSocket",
    tip: "Encrypted data streams through the relay, which cannot read it.",
  },
  http: {
    label: "Relay · HTTP",
    tip: "WebSockets are blocked here, so encrypted chunks travel as plain HTTP requests through the relay.",
  },
} as const;

/** Label and tooltip for a core transport; anything unknown reads as the WebSocket relay. */
export const transportInfo = (via: string) =>
  via === "http" || via === "lan" ? TRANSPORT[via] : TRANSPORT.ws;

/** One transfer's progress UI; create a fresh one per transfer. */
export function createProgressView() {
  let meter = createMeter();
  let route: (typeof TRANSPORT)[keyof typeof TRANSPORT] | null = null;
  return {
    onEvent(e: TransferEvent): void {
      if (e.type === "transport") {
        route = transportInfo(e.via);
        meter = createMeter();
        setText("transport", route.label);
        setText("transport-tip", route.tip);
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
      setText(`${prefix}-sum-route`, route?.label ?? "—");
    },
  };
}

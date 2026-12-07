// What the local-network check (bridge `probe`) means for the person, per OS (pure).
import type { BridgeEvent } from "@nguirim/core";

/** One probe result. */
export type ProbeEvent = Extract<BridgeEvent, { t: "probe" }>;

/** Status line under the "Check local network" button. */
export interface ProbeStatus {
  state: "idle" | "checking" | "ready" | "blocked" | "error";
  title: string;
  detail: string;
}

/** Shown after every non-ready result: nothing is broken, it is only slower. */
const RELAY_STILL_WORKS = "Until then, transfers go through the relay, still end-to-end encrypted.";

export const PROBE_IDLE: ProbeStatus = {
  state: "idle",
  title: "Not checked yet",
  detail: "The check takes about a second.",
};
export const PROBE_CHECKING: ProbeStatus = {
  state: "checking",
  title: "Checking…",
  detail: "If your system asks about the local network, choose Allow.",
};

/** Where to allow nguirim on this OS. */
function allowHint(ua: string): string {
  if (/Mac/.test(ua))
    return "Open System Settings › Privacy & Security › Local Network, turn on nguirim, then check again.";
  if (/Windows/.test(ua))
    return "Allow nguirim on private networks in Windows Security › Firewall & network protection, then check again.";
  return "Allow nguirim in your firewall for the local network, then check again.";
}

/** The status for a probe result; `ua` is the user agent (the webview reports the OS). */
export function describeProbe(ev: ProbeEvent, ua: string): ProbeStatus {
  if (ev.multicast === "ok" && ev.listen === "ok")
    return {
      state: "ready",
      title: "Ready",
      detail: "Devices on this network can connect directly; nothing goes through the relay.",
    };
  if (ev.multicast === "blocked")
    return {
      state: "blocked",
      title: "Local network blocked",
      detail: `${allowHint(ua)} ${RELAY_STILL_WORKS}`,
    };
  return {
    state: "error",
    title: "Couldn't check the local network",
    detail: `This network may not allow direct connections. ${RELAY_STILL_WORKS}`,
  };
}

/** The status when the check itself could not run. */
export const probeFailed = (): ProbeStatus => ({
  state: "error",
  title: "Couldn't run the check",
  detail: `Try again in a moment. ${RELAY_STILL_WORKS}`,
});

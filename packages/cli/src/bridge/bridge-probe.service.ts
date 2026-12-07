/** Bridge `probe`: checks that multicast and TCP listening work, which also triggers the OS network prompts. */

import { createSocket } from "node:dgram";
import { createServer } from "node:net";
import type { BridgeEvent } from "@nguirim/core";

// Local copies until the offline rendezvous task moves them to @nguirim/shared protocol constants.
const OFFLINE_PORT = 45678;
const OFFLINE_GROUP = "239.255.77.77";
/** How long the sockets stay open so the OS prompt can appear. */
const HOLD_MS = 1000;
const BLOCKED_CODES = new Set(["EHOSTUNREACH", "ENETUNREACH", "EACCES", "EPERM", "ENETDOWN"]);

type Probe = Extract<BridgeEvent, { t: "probe" }>;
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException).code ?? "UNKNOWN";

function probeMulticast(): Promise<Pick<Probe, "multicast" | "detail">> {
  return new Promise((resolve) => {
    const sock = createSocket({ type: "udp4", reuseAddr: true });
    const finish = (r: Pick<Probe, "multicast" | "detail">) => {
      sock.close();
      resolve(r);
    };
    sock.once("error", (e) =>
      finish({ multicast: BLOCKED_CODES.has(codeOf(e)) ? "blocked" : "error", detail: codeOf(e) }),
    );
    sock.bind(OFFLINE_PORT, () => {
      try {
        sock.addMembership(OFFLINE_GROUP);
      } catch (e) {
        finish({
          multicast: BLOCKED_CODES.has(codeOf(e)) ? "blocked" : "error",
          detail: codeOf(e),
        });
        return;
      }
      const query = JSON.stringify({ p: "nguirim-v1", t: "query", np: "probe" });
      sock.send(query, OFFLINE_PORT, OFFLINE_GROUP, (err) => {
        if (err)
          finish({
            multicast: BLOCKED_CODES.has(codeOf(err)) ? "blocked" : "error",
            detail: codeOf(err),
          });
        else setTimeout(() => finish({ multicast: "ok" }), HOLD_MS);
      });
    });
  });
}

function probeListen(): Promise<{ listen: Probe["listen"]; detail?: string }> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", (e) => resolve({ listen: "error", detail: codeOf(e) }));
    server.listen(0, () =>
      setTimeout(() => {
        server.close();
        resolve({ listen: "ok" });
      }, HOLD_MS),
    );
  });
}

/** Runs both checks in parallel (about one second) and reports them. */
export async function runBridgeProbe(): Promise<Probe> {
  const [m, l] = await Promise.all([probeMulticast(), probeListen()]);
  const detail = m.detail ?? l.detail;
  return { t: "probe", multicast: m.multicast, listen: l.listen, ...(detail ? { detail } : {}) };
}

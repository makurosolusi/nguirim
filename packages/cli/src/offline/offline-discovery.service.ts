/**
 * Offline discovery (docs/protocol.md §11): the sender answers multicast/broadcast queries for its
 * first code word with its TCP port; the receiver collects answers. Uses `node:dgram` with
 * `reuseAddr` because Bun's UDP API cannot share the port (spikes/RESULTS-D.md).
 */

import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { networkError } from "@nguirim/core";
import {
  OFFLINE_DISCOVERY_MS,
  OFFLINE_GROUP,
  OFFLINE_MAX_PACKET,
  OFFLINE_PORT,
  OFFLINE_QUERY_INTERVAL_MS,
  PROTOCOL_NAME,
} from "@nguirim/shared";

const BROADCAST = "255.255.255.255";
const LOOPBACK = "127.0.0.1";
const QUERY_COUNT = 3;
const MAX_PORT = 65_535;

/** Where discovery runs; tests inject a free port and the loopback interface. */
export interface OfflineNet {
  port: number;
  group: string;
  /** IPv4 addresses of the interfaces to join and query on. */
  interfaces(): string[];
}

/** Non-internal IPv4 interfaces; loopback alone when there are none (same-machine only). */
function lanInterfaces(): string[] {
  const all = Object.values(networkInterfaces()).flat();
  const ips = all.filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i?.address);
  return ips.length ? (ips as string[]) : [LOOPBACK];
}

export const defaultOfflineNet: OfflineNet = {
  port: OFFLINE_PORT,
  group: OFFLINE_GROUP,
  interfaces: lanInterfaces,
};

/** A sender found on the network. */
export interface Candidate {
  host: string;
  port: number;
}

type Packet = { t: "query"; np: string } | { t: "here"; np: string; port: number };

/** One validated discovery packet, or null (too large, not JSON, foreign protocol, bad fields). */
export function parsePacket(buf: Buffer): Packet | null {
  if (buf.length > OFFLINE_MAX_PACKET) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(buf.toString("utf8"));
  } catch {
    return null; // not ours: ignored like any foreign datagram
  }
  if (typeof o !== "object" || o === null || o.p !== PROTOCOL_NAME || typeof o.np !== "string")
    return null;
  if (o.t === "query") return { t: "query", np: o.np };
  const port = o.port;
  if (
    o.t === "here" &&
    Number.isInteger(port) &&
    (port as number) > 0 &&
    (port as number) <= MAX_PORT
  )
    return { t: "here", np: o.np, port: port as number };
  return null;
}

const packet = (p: Packet) => JSON.stringify({ p: PROTOCOL_NAME, ...p });

function bind(sock: Socket, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error) => {
      sock.close();
      reject(networkError(`offline discovery bind ${port}`, e));
    };
    sock.once("error", onError);
    sock.bind(port, () => {
      sock.off("error", onError);
      resolve();
    });
  });
}

/** Sender: answer queries for `nameplate` with `tcpPort` until `close()`. */
export async function respondDiscovery(
  nameplate: string,
  tcpPort: number,
  net: OfflineNet = defaultOfflineNet,
  log: (message: string) => void = () => undefined,
): Promise<{ close(): void }> {
  const sock = createSocket({ type: "udp4", reuseAddr: true });
  await bind(sock, net.port);
  sock.on("error", (e) =>
    log(`offline discovery socket error ${(e as NodeJS.ErrnoException).code}`),
  );
  let joined = 0;
  for (const ip of net.interfaces()) {
    try {
      sock.addMembership(net.group, ip);
      joined++;
    } catch (e) {
      log(`offline discovery: cannot join on one interface (${(e as NodeJS.ErrnoException).code})`);
    }
  }
  if (joined === 0) log("offline discovery: no multicast interface; broadcast only");
  const answer = packet({ t: "here", np: nameplate, port: tcpPort });
  sock.on("message", (buf, from) => {
    const p = parsePacket(buf);
    if (p?.t === "query" && p.np === nameplate) sock.send(answer, from.port, from.address);
  });
  return { close: () => sock.close() };
}

/**
 * Receiver (and the sender's pre-pick check): query for `nameplate` at 0/500/1000 ms on every
 * interface plus broadcast; returns answers collected for `windowMs`, deduped by address:port.
 */
export async function discover(
  nameplate: string,
  opts: { net?: OfflineNet; windowMs?: number; signal?: AbortSignal } = {},
): Promise<Candidate[]> {
  const net = opts.net ?? defaultOfflineNet;
  const windowMs = opts.windowMs ?? OFFLINE_DISCOVERY_MS;
  const sock = createSocket({ type: "udp4" });
  await bind(sock, 0);
  const found = new Map<string, Candidate>();
  sock.on("error", () => undefined); // per-send failures are reported to the send callbacks
  sock.on("message", (buf, from) => {
    const p = parsePacket(buf);
    if (p?.t === "here" && p.np === nameplate)
      found.set(`${from.address}:${p.port}`, { host: from.address, port: p.port });
  });
  sock.setBroadcast(true);
  const query = packet({ t: "query", np: nameplate });
  let closed = false;
  /** Resolves once the datagram left (or failed: an unreachable interface just yields no answers). */
  const sendTo = (host: string) =>
    new Promise<void>((resolve) => {
      if (closed) return resolve();
      sock.send(query, net.port, host, () => resolve());
    });
  // One send at a time: the multicast interface applies to sends issued after it is set, so it
  // must not change while an earlier datagram is still queued.
  const sendAll = async () => {
    for (const ip of net.interfaces()) {
      if (closed) return;
      try {
        sock.setMulticastInterface(ip);
      } catch {
        continue; // interface went away between listing and sending: skip it
      }
      await sendTo(net.group);
    }
    await sendTo(BROADCAST);
  };
  const timers: ReturnType<typeof setTimeout>[] = [];
  for (let i = 0; i < QUERY_COUNT && i * OFFLINE_QUERY_INTERVAL_MS < windowMs; i++)
    timers.push(setTimeout(() => void sendAll(), i * OFFLINE_QUERY_INTERVAL_MS));
  await new Promise<void>((resolve) => {
    const done = setTimeout(resolve, windowMs);
    opts.signal?.addEventListener("abort", () => {
      clearTimeout(done);
      resolve();
    });
  });
  for (const t of timers) clearTimeout(t);
  closed = true;
  sock.close();
  return [...found.values()];
}

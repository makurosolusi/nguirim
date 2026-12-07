/**
 * Channel picker (PLAN §2.2 row 4, amendment 6): the receiver tries LAN, then WebSocket, then
 * HTTP chunks and tells the sender with sealed `transport{via}`. If the sender's WebSocket fails
 * before the first byte it answers `transport{via:"http"}`. Nothing switches after the first byte.
 *
 * `env.forcedTransport()` (the CLI's NGUIRIM_TRANSPORT) forces lan|ws|http on both sides; a forced
 * transport that fails is an error instead of a fallback. "relay" skips LAN but keeps WS → HTTP.
 */

import { ErrorCode, LAN_HANDSHAKE_MS, type TransportMessage } from "@nguirim/shared";
import type { Session } from "./handshake.service.ts";
import { RoomClient, sleep } from "./mailbox.client.ts";
import type { Mailbox } from "./mailbox.types.ts";
import { httpReceive, httpSend, RELAY_STALL_MS } from "./relay-http.client.ts";
import { openWs, wsReceive, wsSend } from "./relay-ws.client.ts";
import { networkError, transferError } from "./transfer.error.ts";
import type { LanHint, TransportEnv, Via } from "./transport.env.ts";

const forcedTransport = (env: TransportEnv) => env.forcedTransport?.() ?? null;

/** The relay room behind `room`; WS and HTTP chunks only exist for relay sessions. */
function relayRoom(room: Mailbox): RoomClient {
  if (room instanceof RoomClient) return room;
  throw networkError("relay transport (offline session)");
}

/** Resolve `p` or fail after `ms` with `error` (default: NETWORK naming `what`). */
export async function withTimeout<T>(
  p: Promise<T>,
  ms: number,
  what: string,
  error?: (cause: Error) => Error,
): Promise<T> {
  const stop = new AbortController();
  const timeout = sleep(ms, stop.signal).then(() => {
    const cause = new Error(`${what} timed out after ${ms} ms`);
    throw error ? error(cause) : networkError(what, cause);
  });
  timeout.catch(() => undefined); // cancelled when `p` settles first
  try {
    return await Promise.race([p, timeout]);
  } finally {
    stop.abort();
  }
}

/** Sender: start the LAN listener when the runtime has LAN and no relay transport is forced. */
export async function senderLan(env: TransportEnv, s: Session) {
  const forced = forcedTransport(env);
  if (!env.lan || (forced && forced !== "lan")) return null;
  return env.lan.listen(s.keys.lan);
}

type Lan = Awaited<ReturnType<typeof senderLan>>;

/** Sender: stream `wire()` over the transport the receiver chose in `msg`. */
export async function sendOverChannel(
  env: TransportEnv,
  s: Session,
  lan: Lan,
  msg: TransportMessage,
  total: number,
  wire: () => ReadableStream<Uint8Array>,
  onVia: (via: Via) => void,
): Promise<void> {
  if (msg.via === "lan") {
    if (!lan || !env.lan)
      throw transferError(ErrorCode.INTEGRITY, "send", new Error("LAN chosen without hints"));
    const socket = await withTimeout(lan.selected, LAN_HANDSHAKE_MS, "LAN select");
    onVia("lan");
    return env.lan.send(socket, wire(), s.room.signal);
  }
  lan?.close();
  const room = relayRoom(s.room);
  if (msg.via === "ws") {
    const ws = await openWs(room, env.openSocket).catch(async (err) => {
      if (forcedTransport(env) === "ws") throw err;
      await s.ctrl.send({ t: "transport", via: "http" });
      return null;
    });
    if (ws) {
      onVia("ws");
      return wsSend(room, ws, wire(), total, env.openSocket);
    }
  }
  onVia("http");
  return httpSend(room, wire());
}

/** Receiver: pick a transport, tell the sender, and return the wire byte stream. */
export async function receiveOverChannel(
  env: TransportEnv,
  s: Session,
  hints: LanHint[],
  total: number,
  onVia: (via: Via) => void,
): Promise<ReadableStream<Uint8Array>> {
  const forced = forcedTransport(env);
  if (!forced || forced === "lan") {
    const socket = env.lan ? await env.lan.dial(hints, s.keys.lan, s.room.signal) : null;
    if (socket && env.lan) {
      const stream = env.lan.receive(socket, total, s.room.signal);
      await s.ctrl.send({ t: "transport", via: "lan" });
      onVia("lan");
      return stream;
    }
    if (forced) throw networkError("LAN connect (LAN transport forced)");
  }
  const room = relayRoom(s.room);
  if (forced !== "http") {
    const ws = await openWs(room, env.openSocket).catch((err) => {
      if (forced === "ws") throw err;
      return null;
    });
    if (ws) {
      const link = wsReceive(room, ws, total, env.openSocket);
      await s.ctrl.send({ t: "transport", via: "ws" });
      const answer = s.ctrl.recv();
      answer.catch(() => undefined); // only consulted until the first byte arrives
      const first = await withTimeout(
        Promise.race([link.ready.then(() => null), answer]),
        RELAY_STALL_MS,
        "waiting for the first byte",
      );
      if (!first) {
        onVia("ws");
        return link.stream;
      }
      link.close();
      if (first.t !== "transport" || first.via !== "http") {
        throw transferError(ErrorCode.INTEGRITY, "receive", new Error(`unexpected ${first.t}`));
      }
      onVia("http");
      return httpReceive(room, total);
    }
  }
  await s.ctrl.send({ t: "transport", via: "http" });
  onVia("http");
  return httpReceive(room, total);
}

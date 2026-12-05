/**
 * Channel picker (PLAN §2.2 row 4, amendment 6): the receiver tries LAN, then WebSocket, then
 * HTTP chunks and tells the sender with sealed `transport{via}`. If the sender's WebSocket fails
 * before the first byte it answers `transport{via:"http"}`. Nothing switches after the first byte.
 *
 * NGUIRIM_TRANSPORT=lan|ws|http forces a single transport on both sides (tests and debugging);
 * a forced transport that fails is an error instead of a fallback. NGUIRIM_TRANSPORT=relay skips
 * LAN but keeps the normal WS → HTTP fallback.
 */

import { ErrorCode, LAN_HANDSHAKE_MS, type TransportMessage } from "@nguirim/shared";
import type { Session } from "./handshake.service.ts";
import { dialLan, type LanHint, lanReceive, lanSend, listenLan } from "./lan.service.ts";
import { sleep } from "./mailbox.client.ts";
import { httpReceive, httpSend, RELAY_STALL_MS } from "./relay-http.client.ts";
import { openWs, wsReceive, wsSend } from "./relay-ws.client.ts";
import { networkError, transferError } from "./transfer.error.ts";

/** A data transport. */
export type Via = TransportMessage["via"];

/** Transport forced by NGUIRIM_TRANSPORT ("relay" = no LAN), or null for LAN → WS → HTTP. */
export function forcedTransport(): Via | "relay" | null {
  const v = process.env.NGUIRIM_TRANSPORT;
  return v === "lan" || v === "ws" || v === "http" || v === "relay" ? v : null;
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

/** Sender: start the LAN listener unless a relay transport is forced. */
export async function senderLan(s: Session) {
  const forced = forcedTransport();
  if (forced && forced !== "lan") return null;
  return listenLan(s.keys.lan);
}

type Lan = Awaited<ReturnType<typeof senderLan>>;

/** Sender: stream `wire()` over the transport the receiver chose in `msg`. */
export async function sendOverChannel(
  s: Session,
  lan: Lan,
  msg: TransportMessage,
  total: number,
  wire: () => ReadableStream<Uint8Array>,
  onVia: (via: Via) => void,
): Promise<void> {
  if (msg.via === "lan") {
    if (!lan)
      throw transferError(ErrorCode.INTEGRITY, "send", new Error("LAN chosen without hints"));
    const socket = await withTimeout(lan.selected, LAN_HANDSHAKE_MS, "LAN select");
    onVia("lan");
    return lanSend(socket, wire(), s.room.signal);
  }
  lan?.close();
  if (msg.via === "ws") {
    const ws = await openWs(s.room).catch(async (err) => {
      if (forcedTransport() === "ws") throw err;
      await s.ctrl.send({ t: "transport", via: "http" });
      return null;
    });
    if (ws) {
      onVia("ws");
      return wsSend(s.room, ws, wire(), total);
    }
  }
  onVia("http");
  return httpSend(s.room, wire());
}

/** Receiver: pick a transport, tell the sender, and return the wire byte stream. */
export async function receiveOverChannel(
  s: Session,
  hints: LanHint[],
  total: number,
  onVia: (via: Via) => void,
): Promise<ReadableStream<Uint8Array>> {
  const forced = forcedTransport();
  if (!forced || forced === "lan") {
    const socket = await dialLan(hints, s.keys.lan, s.room.signal);
    if (socket) {
      const stream = lanReceive(socket, total, s.room.signal);
      await s.ctrl.send({ t: "transport", via: "lan" });
      onVia("lan");
      return stream;
    }
    if (forced) throw networkError("LAN connect (forced by NGUIRIM_TRANSPORT=lan)");
  }
  if (forced !== "http") {
    const ws = await openWs(s.room).catch((err) => {
      if (forced === "ws") throw err;
      return null;
    });
    if (ws) {
      const link = wsReceive(s.room, ws, total);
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
      return httpReceive(s.room, total);
    }
  }
  await s.ctrl.send({ t: "transport", via: "http" });
  onVia("http");
  return httpReceive(s.room, total);
}

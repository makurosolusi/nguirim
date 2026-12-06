import { type Side, WS_SERVER_CAP, WS_SUBPROTOCOL } from "@nguirim/shared";
import { Elysia } from "elysia";
import { wsAuthorization } from "./api.http.ts";
import type { AppContext } from "./app.route.ts";
import type { PipeFrame, PipeSocket, Room } from "./room.store.ts";

const WS_CLOSE_OVERFLOW = 4429;
const WS_CLOSE_REPLACED = 4409;
const WS_IDLE_TIMEOUT_S = 60;

interface Conn {
  room: Room;
  side: Side;
}

function frameBytes(frame: PipeFrame): number {
  return typeof frame === "string" ? Buffer.byteLength(frame) : frame.byteLength;
}

// Elysia types `ws.raw` with its own bun-types copy; the runtime object is Bun's ServerWebSocket.
const rawOf = (ws: { raw: unknown }) => ws.raw as PipeSocket;

/** Elysia parses JSON text frames into objects; turn them back into text, keep binary as is. */
function toFrame(message: unknown): PipeFrame {
  if (typeof message === "string" || message instanceof Uint8Array) return message;
  return JSON.stringify(message);
}

/** GET /v1/rooms/:np/ws: forwards sender frames to the receiver and receiver frames to the sender. */
export function relayWsRoutes({ store, stats }: AppContext) {
  const conns = new WeakMap<PipeSocket, Conn>();

  const forward = (conn: Conn, ws: PipeSocket, frame: PipeFrame) => {
    const { pipe } = conn.room;
    const to: Side = conn.side === "s" ? "r" : "s";
    const size = frameBytes(frame);
    const peer = pipe.sockets[to];
    if (peer) {
      if (peer.getBufferedAmount() + size > WS_SERVER_CAP) return overflow(conn, ws);
      peer.send(frame);
      stats.relayed(size);
      return;
    }
    if (pipe.queuedBytes[to] + size > WS_SERVER_CAP || !store.reserve(size)) {
      return overflow(conn, ws);
    }
    pipe.queue[to].push(frame);
    pipe.queuedBytes[to] += size;
    stats.relayed(size);
  };

  const overflow = (conn: Conn, ws: PipeSocket) => {
    const { pipe } = conn.room;
    const to: Side = conn.side === "s" ? "r" : "s";
    pipe.queue[to] = [];
    store.release(pipe.queuedBytes[to]);
    pipe.queuedBytes[to] = 0;
    ws.close(WS_CLOSE_OVERFLOW, "too much data waiting for the other side");
  };

  return new Elysia().ws("/v1/rooms/:np/ws", {
    // Reap dead sockets: Bun pings every idleTimeout/2 and closes silent peers.
    sendPings: true,
    idleTimeout: WS_IDLE_TIMEOUT_S,
    // Reject bad tokens before the upgrade so clients get a plain JSON error.
    beforeHandle({ request, params, set }) {
      const { authorization, offered } = wsAuthorization(request.headers);
      store.authenticate(params.np, authorization);
      // Bun would echo the first offered protocol (maybe the token), so pin the answer explicitly.
      if (offered) set.headers["Sec-WebSocket-Protocol"] = WS_SUBPROTOCOL;
    },
    open(ws) {
      const { request, params } = ws.data;
      const conn = store.authenticate(params.np, wsAuthorization(request.headers).authorization);
      const { pipe } = conn.room;
      const socket = rawOf(ws);
      const old = pipe.sockets[conn.side];
      if (old && old !== socket) old.close(WS_CLOSE_REPLACED, "replaced by a newer connection");
      pipe.sockets[conn.side] = socket;
      conns.set(socket, conn);
      for (const frame of pipe.queue[conn.side].splice(0)) socket.send(frame);
      store.release(pipe.queuedBytes[conn.side]);
      pipe.queuedBytes[conn.side] = 0;
    },
    message(ws, message) {
      const conn = conns.get(rawOf(ws));
      // Only the current socket of a side may forward; a replaced one is ignored.
      if (!conn || conn.room.pipe.sockets[conn.side] !== rawOf(ws)) return;
      store.touch(conn.room);
      forward(conn, rawOf(ws), toFrame(message));
    },
    close(ws) {
      const socket = rawOf(ws);
      const conn = conns.get(socket);
      if (conn && conn.room.pipe.sockets[conn.side] === socket)
        conn.room.pipe.sockets[conn.side] = null;
    },
  });
}

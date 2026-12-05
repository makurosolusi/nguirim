/**
 * WebSocket relay (PLAN §2.5): S→R frames `[u64 offset][≤ 1 MiB]`, R→S `{t:"ack", offset}` per frame.
 * The sender keeps ≤ 8 MiB of unacked ciphertext and, after a reconnect, retransmits exactly that
 * buffer (amendment 3: no re-encryption). Both sides reconnect up to 5 times (0.5 → 8 s backoff).
 */

import { ErrorCode, REQUEST_TIMEOUT_MS, WS_ACK_WINDOW, WS_FRAME_SIZE } from "@nguirim/shared";
import { ChunkReader } from "./chunk.reader.ts";
import { type RoomClient, sleep } from "./mailbox.client.ts";
import { RELAY_STALL_MS } from "./relay-http.client.ts";
import { networkError, transferError } from "./transfer.error.ts";

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const OFFSET_BYTES = 8;
const CLOSE_NORMAL = 1000;
const CLOSE_ROOM_GONE = 4410;

/** Open the room's WebSocket (Bearer header auth); rejects with NETWORK if it fails before open. */
export function openWs(room: RoomClient): Promise<WebSocket> {
  const url = room.url("ws");
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers: room.auth });
    ws.binaryType = "arraybuffer";
    const timer = setTimeout(() => ws.close(), REQUEST_TIMEOUT_MS);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve(ws);
    };
    ws.onclose = (e) => {
      clearTimeout(timer);
      reject(networkError(`websocket open (close ${e.code})`));
    };
  });
}

/** Reconnect with backoff; a close by room deletion is final. */
async function reopen(room: RoomClient, closeCode: number): Promise<WebSocket> {
  if (closeCode === CLOSE_ROOM_GONE) throw networkError("websocket (room closed by the relay)");
  let last: unknown;
  for (const ms of BACKOFF_MS) {
    await sleep(ms, room.signal);
    try {
      return await openWs(room);
    } catch (err) {
      last = err;
    }
  }
  throw networkError(`websocket reconnect after ${BACKOFF_MS.length} attempts`, last);
}

/** Wake-up flag for event loops: `wait()` returns at once if `poke()` happened since the last wait. */
function notifier(signal: AbortSignal) {
  let dirty = false;
  let wake: (() => void) | null = null;
  const poke = () => {
    dirty = true;
    wake?.();
    wake = null;
  };
  signal.addEventListener("abort", poke, { once: true });
  const wait = async (timeoutMs: number, what: string) => {
    if (!dirty) {
      let timer: Timer | undefined;
      const timedOut = await new Promise<boolean>((r) => {
        wake = () => r(false);
        timer = setTimeout(() => r(true), timeoutMs);
      });
      clearTimeout(timer);
      if (timedOut) throw networkError(`${what} (no progress for ${timeoutMs} ms)`);
    }
    dirty = false;
    if (signal.aborted) throw networkError(what, signal.reason);
  };
  return { poke, wait };
}

const frameOf = (offset: number, data: Uint8Array) => {
  const f = new Uint8Array(OFFSET_BYTES + data.length);
  new DataView(f.buffer).setBigUint64(0, BigInt(offset));
  f.set(data, OFFSET_BYTES);
  return { end: offset + data.length, bytes: f };
};

function parseAck(data: unknown): number | null {
  if (typeof data !== "string") return null;
  try {
    const m = JSON.parse(data) as { t?: unknown; offset?: unknown };
    return m.t === "ack" && Number.isSafeInteger(m.offset) ? (m.offset as number) : null;
  } catch {
    return null; // not an ack: ignore stray text frames
  }
}

/** Stream `total` wire bytes over `first` (already open); resolves once the receiver acked all. */
export async function wsSend(
  room: RoomClient,
  first: WebSocket,
  wire: ReadableStream<Uint8Array>,
  total: number,
): Promise<void> {
  const reader = new ChunkReader(wire);
  const { poke, wait } = notifier(room.signal);
  const unacked: { end: number; bytes: Uint8Array }[] = [];
  let ws = first;
  let sentEnd = 0;
  let acked = 0;
  let dropped: number | null = null;
  const attach = (s: WebSocket) => {
    s.onmessage = (e) => {
      const a = parseAck(e.data);
      if (s !== ws || a === null || a <= acked || a > sentEnd) return;
      acked = a;
      while (unacked[0] && unacked[0].end <= acked) unacked.shift();
      poke();
    };
    s.onclose = (e) => {
      if (s !== ws) return;
      dropped = e.code;
      poke();
    };
  };
  attach(ws);
  try {
    while (acked < total) {
      if (dropped !== null) {
        ws = await reopen(room, dropped);
        dropped = null;
        attach(ws);
        for (const f of unacked) ws.send(f.bytes);
      }
      while (sentEnd < total && sentEnd - acked < WS_ACK_WINDOW && dropped === null) {
        const data = await reader.next(Math.min(WS_FRAME_SIZE, total - sentEnd));
        if (!data) throw new Error(`websocket send: source ended at ${sentEnd} of ${total} bytes`);
        const f = frameOf(sentEnd, data);
        unacked.push(f);
        sentEnd = f.end;
        ws.send(f.bytes);
      }
      if (acked < total) await wait(RELAY_STALL_MS, "websocket send");
    }
  } finally {
    ws.close(CLOSE_NORMAL);
  }
}

/**
 * Receive `total` wire bytes over `first` (already open). Frames are acked as the consumer pulls
 * them, so a slow consumer stalls the sender's window instead of growing memory. `ready` settles
 * on the first data or the first drop.
 */
export function wsReceive(room: RoomClient, first: WebSocket, total: number) {
  const { poke, wait } = notifier(room.signal);
  const queue: Uint8Array[] = [];
  let ws = first;
  let received = 0;
  let delivered = 0;
  let dropped: number | null = null;
  let failure: Error | null = null;
  let markReady = () => {};
  const ready = new Promise<void>((r) => {
    markReady = r;
  });
  const ack = () => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: "ack", offset: delivered }));
  };
  const attach = (s: WebSocket) => {
    s.onmessage = (e) => {
      if (s !== ws || !(e.data instanceof ArrayBuffer) || e.data.byteLength < OFFSET_BYTES) return;
      const buf = new Uint8Array(e.data);
      const offset = Number(new DataView(e.data).getBigUint64(0));
      const data = buf.subarray(OFFSET_BYTES);
      if (offset > received || offset + data.length > total) {
        failure = transferError(ErrorCode.INTEGRITY, room.role, new Error(`ws frame at ${offset}`));
      } else if (offset + data.length > received) {
        queue.push(data.subarray(received - offset));
        received = offset + data.length;
      } else {
        ack(); // duplicate after a reconnect: re-ack so the sender can drop its buffer
      }
      markReady();
      poke();
    };
    s.onclose = (e) => {
      if (s !== ws) return;
      dropped = e.code;
      markReady();
      poke();
    };
  };
  attach(ws);
  room.signal.addEventListener("abort", () => ws.close(CLOSE_NORMAL), { once: true });
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(ctl) {
        for (;;) {
          if (failure) throw failure;
          const data = queue.shift();
          if (data) {
            delivered += data.length;
            ctl.enqueue(data);
            ack();
            if (delivered === total) {
              ctl.close();
              ws.close(CLOSE_NORMAL);
            }
            return;
          }
          if (dropped !== null) {
            ws = await reopen(room, dropped);
            dropped = null;
            attach(ws);
            ack();
            continue;
          }
          await wait(RELAY_STALL_MS, "websocket receive");
        }
      },
      cancel() {
        ws.close(CLOSE_NORMAL);
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, ready, close: () => ws.close(CLOSE_NORMAL) };
}

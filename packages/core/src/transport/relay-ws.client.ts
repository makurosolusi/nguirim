/**
 * WebSocket relay (PLAN §2.5): S→R frames `[u64 offset][≤ 1 MiB]`, R→S `{t:"ack", offset}` per frame.
 * The sender keeps ≤ 8 MiB of unacked ciphertext and retransmits exactly that buffer (amendment 3:
 * no re-encryption) after its own reconnect or when the receiver asks with `{resume:true}`.
 * Both sides reconnect up to 5 times (0.5 → 8 s backoff).
 */

import { ErrorCode, REQUEST_TIMEOUT_MS, WS_ACK_WINDOW, WS_FRAME_SIZE } from "@nguirim/shared";
import { ChunkReader } from "./chunk.reader.ts";
import { type RoomClient, sleep } from "./mailbox.client.ts";
import { RELAY_STALL_MS } from "./relay-http.client.ts";
import { networkError, transferError } from "./transfer.error.ts";
import type { SocketFactory } from "./transport.env.ts";

const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const OFFSET_BYTES = 8;
const CLOSE_NORMAL = 1000;
const CLOSE_ROOM_GONE = 4410;

/** Open the room's WebSocket via the runtime's factory; rejects with NETWORK if it fails before open. */
export function openWs(room: RoomClient, open: SocketFactory): Promise<WebSocket> {
  const url = room.url("ws");
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return new Promise((resolve, reject) => {
    if (room.signal.aborted) return reject(networkError("websocket open", room.signal.reason));
    const ws = open(url, room.token);
    ws.binaryType = "arraybuffer";
    const stop = () => ws.close();
    const timer = setTimeout(stop, REQUEST_TIMEOUT_MS);
    room.signal.addEventListener("abort", stop, { once: true });
    const settle = () => {
      clearTimeout(timer);
      room.signal.removeEventListener("abort", stop);
    };
    ws.onopen = () => {
      settle();
      resolve(ws);
    };
    ws.onclose = (e) => {
      settle();
      reject(networkError(`websocket open (close ${e.code})`));
    };
  });
}

/** Reconnect with backoff; a close by room deletion is final. */
async function reopen(
  room: RoomClient,
  closeCode: number,
  open: SocketFactory,
): Promise<WebSocket> {
  if (closeCode === CLOSE_ROOM_GONE) throw networkError("websocket (room closed by the relay)");
  let last: unknown;
  for (const ms of BACKOFF_MS) {
    await sleep(ms, room.signal);
    try {
      return await openWs(room, open);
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
      let timer: ReturnType<typeof setTimeout> | undefined;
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

/** `{t:"ack", offset, resume?}`; `resume` asks the sender to resend from `offset`. */
function parseAck(data: unknown): { offset: number; resume: boolean } | null {
  if (typeof data !== "string") return null;
  try {
    const m = JSON.parse(data) as { t?: unknown; offset?: unknown; resume?: unknown };
    if (m.t !== "ack" || !Number.isSafeInteger(m.offset)) return null;
    return { offset: m.offset as number, resume: m.resume === true };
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
  open: SocketFactory,
): Promise<void> {
  const reader = new ChunkReader(wire);
  const { poke, wait } = notifier(room.signal);
  const unacked: { end: number; bytes: Uint8Array<ArrayBuffer> }[] = [];
  let ws = first;
  let sentEnd = 0;
  let acked = 0;
  let dropped: number | null = null;
  const attach = (s: WebSocket) => {
    s.onmessage = (e) => {
      const a = parseAck(e.data);
      if (s !== ws || a === null || a.offset > sentEnd) return;
      if (a.offset > acked) {
        acked = a.offset;
        while (unacked[0] && unacked[0].end <= acked) unacked.shift();
      }
      if (a.resume) for (const f of unacked) if (f.end > a.offset) s.send(f.bytes);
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
        ws = await reopen(room, dropped, open);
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
 * them, so a slow consumer stalls the sender's window instead of growing memory. After its own
 * reconnect, or on a gap, it sends a resume ack and drops frames until the sender's rewind arrives.
 * `ready` resolves on the first data and rejects when the socket cannot be recovered.
 */
export function wsReceive(room: RoomClient, first: WebSocket, total: number, open: SocketFactory) {
  const { poke, wait } = notifier(room.signal);
  const queue: Uint8Array[] = [];
  let ws = first;
  let received = 0;
  let delivered = 0;
  let failure: Error | null = null;
  let rewinding = false;
  let stopped = false;
  let recovering: Promise<void> | null = null;
  let markReady = () => {};
  let failReady: (e: Error) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    failReady = reject;
  });
  ready.catch(() => undefined); // the same failure also surfaces through the stream
  const ack = (resume = false) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ t: "ack", offset: delivered, ...(resume ? { resume } : {}) }));
  };
  const fail = (err: Error) => {
    failure ??= err;
    failReady(err);
    poke();
  };
  const recover = (code: number) => {
    recovering ??= reopen(room, code, open)
      .then((next) => {
        ws = next;
        attach(ws);
        rewinding = true;
        ack(true);
      })
      .catch(fail)
      .finally(() => {
        recovering = null;
        poke();
      });
  };
  const attach = (s: WebSocket) => {
    s.onmessage = (e) => {
      if (s !== ws || !(e.data instanceof ArrayBuffer) || e.data.byteLength < OFFSET_BYTES) return;
      const offset = Number(new DataView(e.data).getBigUint64(0));
      const data = new Uint8Array(e.data).subarray(OFFSET_BYTES);
      if (offset + data.length > total) {
        fail(transferError(ErrorCode.INTEGRITY, room.role, new Error(`ws frame at ${offset}`)));
        return;
      }
      if (offset > received) {
        if (!rewinding) ack(true); // frames were lost: ask once for a rewind, drop until it comes
        rewinding = true;
        return;
      }
      rewinding = false;
      if (offset + data.length > received) {
        queue.push(data.subarray(received - offset));
        received = offset + data.length;
        markReady();
        poke();
      } else {
        ack(); // duplicate from a rewind: re-ack so the sender can drop its buffer
      }
    };
    s.onclose = (e) => {
      if (s !== ws || stopped || received >= total) return;
      recover(e.code);
      poke();
    };
  };
  const stop = () => {
    stopped = true;
    ws.close(CLOSE_NORMAL);
  };
  attach(ws);
  room.signal.addEventListener("abort", stop, { once: true });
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
          if (recovering) await recovering;
          else await wait(RELAY_STALL_MS, "websocket receive");
        }
      },
      cancel: () => stop(),
    },
    { highWaterMark: 0 },
  );
  return { stream, ready, close: stop };
}

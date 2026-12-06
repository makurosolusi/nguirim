/** HTTP chunk relay (PLAN §2.5): sender PUTs 4 MiB chunks, receiver GETs them in order. */

import { CHUNK_SIZE, ErrorCode } from "@nguirim/shared";
import { plainBytes } from "../crypto/bytes.util.ts";
import { ChunkReader } from "./chunk.reader.ts";
import { type RoomClient, relayError, relayFetch, retryAfterMs, sleep } from "./mailbox.client.ts";
import { networkError, TransferError, transferError } from "./transfer.error.ts";

const HTTP_ACCEPTED = 202;
const HTTP_TOO_MANY = 429;
const NETWORK_RETRIES = 5;
const FIRST_POLL_MS = 200;
/** Give up when the relay keeps us waiting (429 / 202) this long without progress. */
export const RELAY_STALL_MS = 120_000;

/**
 * Run one chunk request until it gives a final answer: 429/202 wait for Retry-After (bounded by
 * RELAY_STALL_MS); a 202 polls again after 200 ms, doubling up to Retry-After, so a chunk that
 * lands soon is fetched soon. Network errors and 5xx retry with backoff. Re-sending a chunk is idempotent.
 */
async function untilFinal(room: RoomClient, operation: string, make: () => Promise<Response>) {
  const started = Date.now();
  let failures = 0;
  let polls = 0;
  for (;;) {
    let res: Response;
    try {
      res = await make();
    } catch (err) {
      if (!(err instanceof TransferError) || err.code !== "NETWORK" || room.signal.aborted)
        throw err;
      if (++failures > NETWORK_RETRIES) throw err;
      await sleep(250 * 2 ** failures, room.signal);
      continue;
    }
    const wait = res.status === HTTP_TOO_MANY || res.status === HTTP_ACCEPTED;
    if (!wait && res.status < 500) return res;
    await res.body?.cancel();
    if (!wait && ++failures > NETWORK_RETRIES) throw await relayError(res, room.role, operation);
    if (Date.now() - started > RELAY_STALL_MS) {
      throw networkError(`${operation} (relay kept us waiting for ${RELAY_STALL_MS} ms)`);
    }
    const delay =
      res.status === HTTP_ACCEPTED
        ? Math.min(retryAfterMs(res), FIRST_POLL_MS * 2 ** polls++)
        : wait
          ? retryAfterMs(res)
          : 250 * 2 ** failures;
    await sleep(delay, room.signal);
  }
}

/** Upload `wire` as numbered chunks; only the chunk in flight is held in memory. */
export async function httpSend(room: RoomClient, wire: ReadableStream<Uint8Array>): Promise<void> {
  const reader = new ChunkReader(wire);
  for (let i = 0; ; i++) {
    const chunk = await reader.next(CHUNK_SIZE);
    if (!chunk) return;
    const op = `upload chunk ${i}`;
    const res = await untilFinal(room, op, () =>
      relayFetch(
        room.url(`chunks/${i}`),
        { method: "PUT", headers: room.auth, body: plainBytes(chunk) },
        op,
        room.signal,
      ),
    );
    if (!res.ok) throw await relayError(res, room.role, op);
  }
}

/** Download `wireBytes` bytes of chunks as a pull-driven stream (one chunk buffered at a time). */
export function httpReceive(room: RoomClient, wireBytes: number): ReadableStream<Uint8Array> {
  const last = Math.max(0, Math.ceil(wireBytes / CHUNK_SIZE) - 1);
  let i = 0;
  let got = 0;
  return new ReadableStream<Uint8Array>(
    {
      async pull(ctl) {
        const op = `download chunk ${i}`;
        const res = await untilFinal(room, op, () =>
          relayFetch(room.url(`chunks/${i}`), { headers: room.auth }, op, room.signal),
        );
        if (!res.ok) throw await relayError(res, room.role, op);
        const data = new Uint8Array(await res.arrayBuffer());
        got += data.length;
        const expected = i < last ? (i + 1) * CHUNK_SIZE : wireBytes;
        if (got !== expected) {
          throw transferError(
            ErrorCode.INTEGRITY,
            room.role,
            new Error(`${op}: ${got} != ${expected}`),
          );
        }
        ctl.enqueue(data);
        if (i++ === last) ctl.close();
      },
    },
    { highWaterMark: 0 },
  );
}

/** In-process relay and payload helpers for transport tests. */

import { createHash, randomBytes } from "node:crypto";
import { createApp, serveOptions } from "../../../server/src/app.route.ts";
import type { Room } from "../../../server/src/room.store.ts";
import { loadConfig, type ServerConfig } from "../../../server/src/server.config.ts";
import { startReceive, startSend, type TransferEvent } from "../../src/transport/transport.env.ts";

/** Starts the real relay on 127.0.0.1:0; `room(np)` exposes server-side room state. */
export function startRelay(overrides: Partial<ServerConfig> = {}) {
  const config = { ...loadConfig({}), mailboxPollS: 2, ...overrides };
  const made = createApp({ config, assets: () => undefined });
  made.app.listen({ ...serveOptions(config), port: 0, hostname: "127.0.0.1" });
  const url = new URL(`http://127.0.0.1:${made.app.server?.port}`);
  const rooms = (made.store as unknown as { rooms: Map<string, Room> }).rooms; // test-only peek
  return {
    url,
    store: made.store,
    stats: made.stats,
    room: (np: string) => rooms.get(np),
    stop: () => made.app.stop(true),
  };
}

const setTransportEnv = (via: string | undefined) => {
  if (via === undefined) delete process.env.NGUIRIM_TRANSPORT;
  else process.env.NGUIRIM_TRANSPORT = via;
};
/** Active `withTransport` calls, oldest first; overlapping calls must not restore each other's value. */
const active: { via: string | undefined }[] = [];
let outside: string | undefined;

/**
 * Run `fn` with NGUIRIM_TRANSPORT set (undefined = unset). When it ends the env goes back to the
 * newest call still running, or to the value from before the first call once none is.
 */
export async function withTransport<T>(via: string | undefined, fn: () => Promise<T>): Promise<T> {
  if (active.length === 0) outside = process.env.NGUIRIM_TRANSPORT;
  const entry = { via };
  active.push(entry);
  setTransportEnv(via);
  try {
    return await fn();
  } finally {
    active.splice(active.indexOf(entry), 1);
    setTransportEnv(active.length ? active[active.length - 1]?.via : outside);
  }
}

/** A stream of `data` in 64 KiB pieces. */
export function streamOf(data: Uint8Array): ReadableStream<Uint8Array> {
  let off = 0;
  return new ReadableStream({
    pull(ctl) {
      if (off >= data.length) return ctl.close();
      ctl.enqueue(data.slice(off, off + 65536));
      off += 65536;
    },
  });
}

/** Deterministic pseudo-random stream of `total` bytes generated on demand (nothing retained). */
export function generated(total: number, seed = 1): ReadableStream<Uint8Array> {
  let off = 0;
  let x = seed;
  return new ReadableStream({
    pull(ctl) {
      if (off >= total) return ctl.close();
      const n = Math.min(1 << 20, total - off);
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i += 4) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        out[i] = x;
        out[i + 1] = x >>> 8;
        out[i + 2] = x >>> 16;
        out[i + 3] = x >>> 24;
      }
      off += n;
      ctl.enqueue(out);
    },
  });
}

/** Read a stream fully into one array. */
export async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** SHA-256 of a stream, optionally sleeping `delayMs` per chunk to throttle the consumer. */
export async function digest(stream: ReadableStream<Uint8Array>, delayMs = 0): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of stream) {
    h.update(chunk);
    if (delayMs) await Bun.sleep(delayMs);
  }
  return h.digest("hex");
}

export const random = (n: number) => new Uint8Array(randomBytes(n));

/** Full send → receive of `data` through `server`; returns what arrived plus both event logs. */
export async function roundTrip(server: URL, data: Uint8Array, hooks: RoundTripHooks = {}) {
  const sendEvents: TransferEvent[] = [];
  const recvEvents: TransferEvent[] = [];
  const sender = await startSend({ server, onEvent: (e) => sendEvents.push(e) });
  const offer = { kind: "text" as const, name: "msg", fileCount: 1, bytes: data.length };
  const sending = sender.transfer(offer, () => streamOf(data));
  const receiver = await startReceive({
    server,
    code: sender.code,
    onEvent: (e) => {
      recvEvents.push(e);
      hooks.onReceiveEvent?.(e, sender.code);
    },
  });
  await hooks.beforeAccept?.(sender.code);
  let got: Uint8Array = new Uint8Array(0);
  await receiver.accept(async (plain) => {
    got = await collect(plain);
  });
  await sending;
  return { got, offer: receiver.offer, sendEvents, recvEvents, code: sender.code };
}

export interface RoundTripHooks {
  onReceiveEvent?: (e: TransferEvent, code: string) => void;
  beforeAccept?: (code: string) => Promise<void>;
}

/** Transport chosen in an event log. */
export const viaOf = (events: TransferEvent[]) =>
  events.flatMap((e) => (e.type === "transport" ? [e.via] : []));

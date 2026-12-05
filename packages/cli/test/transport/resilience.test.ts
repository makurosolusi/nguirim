import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { WS_ACK_WINDOW, WS_SERVER_CAP } from "@nguirim/shared";
import { concat } from "../../src/crypto/bytes.util.ts";
import { senderTimeouts, startReceive, startSend } from "../../src/transport/session.service.ts";
import {
  digest,
  generated,
  random,
  roundTrip,
  startRelay,
  streamOf,
  viaOf,
  withTransport,
} from "./transport.harness.ts";

const MiB = 1024 * 1024;
const relay = startRelay();
const tightRelay = startRelay({ roomBufferChunks: 2 });
const defaults = { ...senderTimeouts };
afterEach(() => Object.assign(senderTimeouts, defaults));
afterAll(() => {
  relay.stop();
  tightRelay.stop();
});
const npOf = (code: string) => code.split("-")[0] as string;

describe("relay resilience", () => {
  test("WebSocket killed on both sides mid-transfer resumes byte-identical", async () => {
    const data = random(20 * MiB);
    let killed = 0;
    const r = await withTransport("ws", () =>
      roundTrip(relay.url, data, {
        onReceiveEvent: (e, code) => {
          if (e.type !== "progress" || killed || e.bytes < 6 * MiB) return;
          const pipe = relay.room(npOf(code))?.pipe;
          for (const ws of [pipe?.sockets.s, pipe?.sockets.r]) {
            if (ws) {
              ws.close(1011, "test kill");
              killed++;
            }
          }
        },
      }),
    );
    expect(killed).toBe(2);
    expect(viaOf(r.recvEvents)).toEqual(["ws"]);
    expect(Buffer.compare(r.got, data)).toBe(0);
  }, 30_000);

  test("only the receiver drops and queued frames are lost: rewind resends them", async () => {
    const data = random(20 * MiB);
    let lost = 0;
    let killed = false;
    const r = await withTransport("ws", () =>
      roundTrip(relay.url, data, {
        onReceiveEvent: (e, code) => {
          if (e.type !== "progress" || killed || e.bytes < 4 * MiB) return;
          killed = true;
          const room = relay.room(npOf(code));
          room?.pipe.sockets.r?.close(1011, "test kill receiver");
          // While the receiver is away the relay queues the sender's frames; drop the first one.
          const drop = setInterval(() => {
            const frame = room?.pipe.queue.r.shift();
            if (!room || !frame) return;
            const size = typeof frame === "string" ? frame.length : frame.byteLength;
            room.pipe.queuedBytes.r -= size;
            relay.store.release(size);
            lost++;
            clearInterval(drop);
          }, 2);
          setTimeout(() => clearInterval(drop), 2000);
        },
      }),
    );
    expect(lost).toBe(1);
    expect(viaOf(r.recvEvents)).toEqual(["ws"]);
    expect(Buffer.compare(r.got, data)).toBe(0);
  }, 30_000);

  test("sender's WebSocket fails before the first byte: both switch to HTTP (amendment 6)", async () => {
    const Real = globalThis.WebSocket;
    // test-only: the sender's socket goes to a closed port, the receiver's to the relay.
    globalThis.WebSocket = class extends Real {
      constructor(url: string | URL, opts?: Bun.WebSocketOptions) {
        const np = new URL(String(url)).pathname.split("/")[3] ?? "";
        const sender = `Bearer ${relay.room(np)?.tokens.s}`;
        const auth = (opts as { headers?: Record<string, string> })?.headers?.authorization;
        super(auth === sender ? "ws://127.0.0.1:1/" : url, opts);
      }
    } as typeof WebSocket;
    try {
      const data = random(5 * MiB);
      const r = await withTransport("relay", () => roundTrip(relay.url, data));
      expect(viaOf(r.sendEvents)).toEqual(["http"]);
      expect(viaOf(r.recvEvents)).toEqual(["http"]);
      expect(Buffer.compare(r.got, data)).toBe(0);
    } finally {
      globalThis.WebSocket = Real;
    }
  }, 30_000);

  test("HTTP survives 429/202, and the done wait covers the receiver still draining", async () => {
    senderTimeouts.doneWaitMs = 200; // far below the receiver's drain time after the last PUT
    const statuses: number[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Request | URL | string, init?: RequestInit) => {
      const res = await realFetch(input, init);
      if (String(input instanceof Request ? input.url : input).includes("/chunks/")) {
        statuses.push(res.status);
      }
      return res;
    }) as typeof fetch;
    try {
      const data = random(13 * MiB); // 4 chunks through a 2-chunk relay buffer
      const sender = await startSend({ server: tightRelay.url });
      const offer = { kind: "files" as const, name: "big", fileCount: 1, bytes: data.length };
      const sending = withTransport("http", () => sender.transfer(offer, () => streamOf(data)));
      const receiver = await startReceive({ server: tightRelay.url, code: sender.code });
      let first = true;
      const chunks: Uint8Array[] = [];
      await withTransport("http", () =>
        receiver.accept(async (plain) => {
          for await (const c of plain) {
            await Bun.sleep(first ? 1500 : 3); // slow start fills the buffer, then a slow drain
            first = false;
            chunks.push(c);
          }
        }),
      );
      await sending;
      expect(Buffer.compare(concat(...chunks), data)).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(statuses).toContain(429);
    expect(statuses).toContain(202);
  }, 30_000);

  test("throttled 64 MiB over WS: relay holds ≤ the sender window, RSS growth < 64 MiB", async () => {
    const total = 64 * MiB;
    const expected = await digest(generated(total, 7));
    Bun.gc(true);
    const rss0 = process.memoryUsage().rss;
    let peakRss = rss0;
    let peakHeld = 0;
    let connectedSamples = 0;
    const sender = await startSend({ server: relay.url });
    const sample = setInterval(() => {
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      const pipe = relay.room(npOf(sender.code))?.pipe;
      if (!pipe?.sockets.r || !pipe.sockets.s) return;
      connectedSamples++;
      const held = pipe.sockets.r.getBufferedAmount() + pipe.queuedBytes.r;
      peakHeld = Math.max(peakHeld, held);
    }, 5);
    try {
      const offer = { kind: "files" as const, name: "big", fileCount: 1, bytes: total };
      const sending = withTransport("ws", () => sender.transfer(offer, () => generated(total, 7)));
      const receiver = await startReceive({ server: relay.url, code: sender.code });
      let got = "";
      await withTransport("ws", () =>
        receiver.accept(async (plain) => {
          got = await digest(plain, 2); // ~2 ms per 64 KiB record ≈ 20-30 MiB/s
        }),
      );
      await sending;
      expect(got).toBe(expected);
    } finally {
      clearInterval(sample);
    }
    expect(connectedSamples).toBeGreaterThan(10);
    expect(peakHeld).toBeLessThanOrEqual(WS_ACK_WINDOW + 64 * 1024);
    expect(peakHeld).toBeLessThan(WS_SERVER_CAP);
    expect(peakRss - rss0).toBeLessThan(64 * MiB);
  }, 40_000);
});

import { afterAll, describe, expect, test } from "bun:test";
import { WS_SERVER_CAP } from "@nguirim/shared";
import { concat } from "../../src/crypto/bytes.util.ts";
import { startReceive, startSend } from "../../src/transport/session.service.ts";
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
afterAll(() => {
  relay.stop();
  tightRelay.stop();
});

describe("relay resilience", () => {
  test("WebSocket killed mid-transfer resumes byte-identical", async () => {
    const data = random(20 * MiB);
    let killed = 0;
    const r = await withTransport("ws", () =>
      roundTrip(relay.url, data, {
        onReceiveEvent: (e, code) => {
          if (e.type !== "progress" || killed || e.bytes < 6 * MiB) return;
          const pipe = relay.room(code.split("-")[0] as string)?.pipe;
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

  test("HTTP chunks survive 429 (buffer full) and 202 (not uploaded yet)", async () => {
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
            if (first) await Bun.sleep(1500); // slow start: the sender fills the relay buffer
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

  test("throttled 64 MiB over WS: bounded relay queue and RSS growth < 64 MiB", async () => {
    const total = 64 * MiB;
    const expected = await digest(generated(total, 7));
    Bun.gc(true);
    const rss0 = process.memoryUsage().rss;
    let peakRss = rss0;
    let peakQueue = 0;
    const sender = await startSend({ server: relay.url });
    const np = sender.code.split("-")[0] as string;
    const sample = setInterval(() => {
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      const pipe = relay.room(np)?.pipe;
      if (pipe) peakQueue = Math.max(peakQueue, pipe.queuedBytes.r, pipe.queuedBytes.s);
    }, 20);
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
    expect(peakQueue).toBeLessThanOrEqual(WS_SERVER_CAP);
    expect(peakRss - rss0).toBeLessThan(64 * MiB);
  }, 40_000);
});

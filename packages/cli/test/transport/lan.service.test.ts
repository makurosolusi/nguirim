import { describe, expect, test } from "bun:test";
import { connect, createServer, type Socket } from "node:net";
import { concat, u8 } from "../../src/crypto/bytes.util.ts";
import { dialLan, lanReceive, lanSend, listenLan } from "../../src/transport/lan.service.ts";
import { collect, random, streamOf } from "./transport.harness.ts";

const key = () => random(32);
const signal = new AbortController().signal;
const loopback = (hints: { host: string; port: number }[]) =>
  hints.filter((h) => h.host === "127.0.0.1");

/** A raw TCP server on 127.0.0.1 whose connection handler is `onSocket`. */
async function rawServer(onSocket: (s: Socket) => void) {
  const server = createServer(onSocket);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { port: (server.address() as { port: number }).port, close: () => server.close() };
}

const firstBytes = (s: Socket, n: number) =>
  new Promise<Uint8Array>((resolve) => {
    let buf: Uint8Array = new Uint8Array(0);
    s.on("data", (d: Buffer) => {
      buf = concat(buf, u8(d));
      if (buf.length >= n) resolve(buf);
    });
  });

describe("LAN", () => {
  test("authenticated loopback transfer with select byte", async () => {
    const k = key();
    const lan = await listenLan(k);
    expect(lan.hints.some((h) => h.host === "127.0.0.1")).toBe(true);
    const socket = await dialLan(loopback(lan.hints), k, signal);
    expect(socket).not.toBeNull();
    const data = random(300_000);
    const sent = lan.selected.then((s) => lanSend(s, streamOf(data), signal));
    const got = await collect(lanReceive(socket as Socket, data.length, signal));
    await sent;
    expect(Buffer.compare(got, data)).toBe(0);
  });

  test("wrong LAN key is rejected on both sides", async () => {
    const lan = await listenLan(key());
    let selected = false;
    void lan.selected.then(() => {
      selected = true;
    });
    expect(await dialLan(loopback(lan.hints), key(), signal)).toBeNull();
    expect(selected).toBe(false);
    lan.close();
  });

  test("receiver rejects a fake sender that reflects its own tag", async () => {
    const fake = await rawServer(async (s) => {
      s.write(random(32)); // Ns
      const msg = await firstBytes(s, 64); // Nr || tagR
      s.write(msg.subarray(32)); // reflect tagR as if it were tagS
    });
    expect(await dialLan([{ host: "127.0.0.1", port: fake.port }], key(), signal)).toBeNull();
    fake.close();
  });

  test("sender rejects a peer that reflects its nonce and sends no valid tag", async () => {
    const lan = await listenLan(key());
    const port = loopback(lan.hints)[0]?.port as number;
    const s = connect({ host: "127.0.0.1", port });
    const ns = await firstBytes(s, 32);
    const closed = new Promise<void>((r) => s.on("close", () => r()));
    s.on("error", () => undefined); // reset by peer is expected
    s.write(concat(ns.subarray(0, 32), ns.subarray(0, 32))); // Nr = Ns, "tag" = Ns
    await closed; // sender dropped us without answering a tag
    let selected = false;
    void lan.selected.then(() => {
      selected = true;
    });
    await Bun.sleep(20);
    expect(selected).toBe(false);
    lan.close();
  });

  test("unreachable and refused hints give up within the 1.5 s probe cap", async () => {
    const refused = await rawServer(() => undefined);
    refused.close(); // port now refuses connections
    await Bun.sleep(20);
    const t0 = performance.now();
    const hints = [
      { host: "192.0.2.1", port: 9 }, // TEST-NET-1: never answers
      { host: "127.0.0.1", port: refused.port },
    ];
    expect(await dialLan(hints, key(), signal)).toBeNull();
    expect(performance.now() - t0).toBeLessThan(2500);
  });

  test("silent peer hits the 2 s handshake timeout", async () => {
    const silent = await rawServer(() => undefined);
    const t0 = performance.now();
    expect(await dialLan([{ host: "127.0.0.1", port: silent.port }], key(), signal)).toBeNull();
    const ms = performance.now() - t0;
    expect(ms).toBeGreaterThan(1900);
    expect(ms).toBeLessThan(2600);
    silent.close();
  });
});

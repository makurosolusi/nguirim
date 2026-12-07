/** Offline discovery over loopback multicast: answers, dedupe, packet cap and foreign packets. */

import { describe, expect, test } from "bun:test";
import { createSocket } from "node:dgram";
import { OFFLINE_MAX_PACKET } from "@nguirim/shared";
import {
  discover,
  parsePacket,
  respondDiscovery,
} from "../../src/offline/offline-discovery.service.ts";
import { testNet } from "./offline.harness.ts";

const WINDOW_MS = 700;
const pkt = (o: unknown) => Buffer.from(JSON.stringify(o));
const keys = (cs: { host: string; port: number }[]) => cs.map((c) => `${c.host}:${c.port}`);

/** The broadcast also reaches the responder through this host's LAN address, so one sender can
 * appear once per address; dedupe means each address:port at most once. */
function expectDeduped(cs: { host: string; port: number }[]) {
  expect(new Set(keys(cs)).size).toBe(cs.length);
}

describe("parsePacket", () => {
  test("accepts query and here", () => {
    expect(parsePacket(pkt({ p: "nguirim-v1", t: "query", np: "sapi" }))).toEqual({
      t: "query",
      np: "sapi",
    });
    expect(parsePacket(pkt({ p: "nguirim-v1", t: "here", np: "sapi", port: 4000 }))).toEqual({
      t: "here",
      np: "sapi",
      port: 4000,
    });
  });

  test.each([
    ["foreign p", { p: "other", t: "query", np: "sapi" }],
    ["no np", { p: "nguirim-v1", t: "query" }],
    ["port 0", { p: "nguirim-v1", t: "here", np: "sapi", port: 0 }],
    ["port too big", { p: "nguirim-v1", t: "here", np: "sapi", port: 70_000 }],
    ["port a string", { p: "nguirim-v1", t: "here", np: "sapi", port: "80" }],
    ["unknown t", { p: "nguirim-v1", t: "hello", np: "sapi" }],
  ])("ignores %s", (_, o) => {
    expect(parsePacket(pkt(o))).toBeNull();
  });

  test("ignores non-JSON and packets over the cap", () => {
    expect(parsePacket(Buffer.from("garbage"))).toBeNull();
    const pad = "x".repeat(OFFLINE_MAX_PACKET);
    expect(parsePacket(pkt({ p: "nguirim-v1", t: "query", np: "sapi", pad }))).toBeNull();
  });
});

describe("discover ↔ respondDiscovery on loopback", () => {
  test("finds the sender once despite three queries (dedupe by address:port)", async () => {
    const net = testNet();
    const r = await respondDiscovery("sapi", 4242, net);
    try {
      const found = await discover("sapi", { net, windowMs: 1200 });
      expectDeduped(found);
      expect(keys(found)).toContain("127.0.0.1:4242");
      expect(found.every((c) => c.port === 4242)).toBe(true);
    } finally {
      r.close();
    }
  });

  test("does not answer for another word", async () => {
    const net = testNet();
    const r = await respondDiscovery("sapi", 4242, net);
    try {
      expect(await discover("kuda", { net, windowMs: WINDOW_MS })).toEqual([]);
    } finally {
      r.close();
    }
  });

  test("two senders sharing the port (reuseAddr) are both found", async () => {
    const net = testNet();
    const a = await respondDiscovery("sapi", 1111, net);
    const b = await respondDiscovery("sapi", 2222, net);
    try {
      const found = await discover("sapi", { net, windowMs: WINDOW_MS });
      expectDeduped(found);
      expect(keys(found)).toContain("127.0.0.1:1111");
      expect(keys(found)).toContain("127.0.0.1:2222");
    } finally {
      a.close();
      b.close();
    }
  });

  test("ignores oversized, foreign and other-word replies", async () => {
    const net = testNet();
    // A fake responder that answers every query with junk plus one good reply.
    const sock = createSocket({ type: "udp4", reuseAddr: true });
    await new Promise<void>((r) => sock.bind(net.port, r));
    sock.addMembership(net.group, "127.0.0.1");
    sock.on("message", (_buf, from) => {
      const pad = "x".repeat(OFFLINE_MAX_PACKET);
      for (const o of [
        { p: "nguirim-v1", t: "here", np: "sapi", port: 9, pad },
        { p: "other", t: "here", np: "sapi", port: 10 },
        { p: "nguirim-v1", t: "here", np: "kuda", port: 11 },
        { p: "nguirim-v1", t: "here", np: "sapi", port: 12 },
      ])
        sock.send(JSON.stringify(o), from.port, from.address);
    });
    try {
      const found = await discover("sapi", { net, windowMs: WINDOW_MS });
      expectDeduped(found);
      expect(new Set(found.map((c) => c.port))).toEqual(new Set([12]));
    } finally {
      sock.close();
    }
  });

  test("queries every listed interface in turn, even after one fails", async () => {
    const net = testNet();
    const r = await respondDiscovery("sapi", 4242, net);
    // 192.0.2.1 (TEST-NET-1) is not a local address: its multicast send fails; loopback still goes.
    const twoIfaces = { ...net, interfaces: () => ["192.0.2.1", "127.0.0.1"] };
    try {
      const found = await discover("sapi", { net: twoIfaces, windowMs: WINDOW_MS });
      // A 127.0.0.1 source can only come from the loopback multicast query (broadcast leaves via the LAN).
      expect(keys(found)).toContain("127.0.0.1:4242");
    } finally {
      r.close();
    }
  });

  test("abort ends discovery early", async () => {
    const ctl = new AbortController();
    const start = Date.now();
    const p = discover("sapi", { net: testNet(), windowMs: 5000, signal: ctl.signal });
    setTimeout(() => ctl.abort(), 100);
    expect(await p).toEqual([]);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

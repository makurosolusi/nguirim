/**
 * Bridge ↔ bridge with the relay unreachable: `offline:true` pairs over the default discovery
 * (port 45678, this machine's interfaces) and moves the data over LAN; `offline:false` is unchanged.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { senderPake } from "@nguirim/core";
import { generateSecretWords, OFFLINE_RELAY_TIMEOUT_MS, parseCode } from "@nguirim/shared";
import { respondDiscovery } from "../../src/offline/offline-discovery.service.ts";
import { SocketMailbox } from "../../src/offline/socket.mailbox.ts";
import { sha256File, startBridge } from "../bridge/bridge.harness.ts";
import { startRelay } from "../transport/transport.harness.ts";

const TEST_MS = 60_000;
const MIB = 1024 * 1024;
const UNREACHABLE = new URL("http://127.0.0.1:1/"); // test-only: nothing listens on port 1

/** Well under the 60 s request timeout a hanging relay would otherwise cost. */
const FALLBACK_MAX_MS = OFFLINE_RELAY_TIMEOUT_MS + 5000;

let work: string;
/** A "relay" that accepts TCP connections and never answers. */
const held: Socket[] = [];
const hanging = createServer((s) => void held.push(s));
let HANGING: URL;
beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "nguirim-offline-e2e-"));
  await new Promise<void>((r) => hanging.listen(0, "127.0.0.1", r));
  HANGING = new URL(`http://127.0.0.1:${(hanging.address() as { port: number }).port}/`);
});
afterAll(async () => {
  for (const s of held) s.destroy();
  hanging.close();
  await rm(work, { recursive: true, force: true });
});

async function randomFile(path: string, bytes: number) {
  const chunk = crypto.getRandomValues(new Uint8Array(MIB));
  const w = Bun.file(path).writer();
  for (let n = 0; n < bytes; n += MIB) w.write(chunk.subarray(0, Math.min(MIB, bytes - n)));
  await w.end();
}

test(
  "offline bridge ↔ bridge, relay down: 32 MiB arrives intact via lan",
  async () => {
    const src = join(work, "big.bin");
    const dest = join(work, "dest");
    await mkdir(dest);
    await randomFile(src, 32 * MIB);
    const a = startBridge({ server: UNREACHABLE });
    a.send({ t: "send", paths: [src], offline: true });
    const code = await a.waitFor("code");
    expect(code.offline).toBe(true);
    await a.waitFor("mode");
    const b = startBridge({ server: UNREACHABLE });
    b.send({ t: "receive", code: code.code, dest, offline: true });
    await b.waitFor("offer");
    expect(b.events.some((e) => e.t === "mode" && e.offline)).toBe(true);
    b.send({ t: "accept" });
    const done = await b.waitFor("done");
    expect(done.via).toBe("lan");
    expect(done.items).toEqual([join(dest, "big.bin")]);
    expect(await sha256File(join(dest, "big.bin"))).toBe(await sha256File(src));
    expect((await a.waitFor("done")).via).toBe("lan");
    expect(await a.exit).toBe(0);
    expect(await b.exit).toBe(0);
  },
  TEST_MS,
);

test("offline:false with the relay down is today's NETWORK error, no offline mode", async () => {
  const a = startBridge({ server: UNREACHABLE });
  a.send({ t: "send", text: "hi", offline: false });
  const err = await a.waitFor("error");
  expect(err).toMatchObject({ code: "NETWORK", fatal: true });
  expect(await a.exit).toBe(1);
  expect(a.events.some((e) => e.t === "code" || e.t === "mode")).toBe(false);
});

test("offline receive with nobody on the network falls back to the relay", async () => {
  const b = startBridge({ server: UNREACHABLE });
  b.send({ t: "receive", code: "sapi-kuda-kerbau", dest: work, offline: true });
  const err = await b.waitFor("error");
  expect(err).toMatchObject({ code: "NETWORK", fatal: true }); // the relay join, after discovery
  expect(b.events.some((e) => e.t === "mode")).toBe(false);
  expect(await b.exit).toBe(1);
});

test(
  "offline sender with a relay that never answers falls back within the offline relay timeout",
  async () => {
    const start = Date.now();
    const a = startBridge({ server: HANGING });
    a.send({ t: "send", text: "hello offline", offline: true });
    const code = await a.waitFor("code");
    expect(code.offline).toBe(true);
    expect(Date.now() - start).toBeLessThan(FALLBACK_MAX_MS);
    expect(held.length).toBeGreaterThan(0); // the relay really was tried
    const b = startBridge({ server: HANGING });
    b.send({ t: "receive", code: code.code, dest: work, offline: true });
    await b.waitFor("offer");
    b.send({ t: "accept" });
    expect(await b.waitFor("done")).toMatchObject({ text: "hello offline", via: "lan" });
    expect(await a.exit).toBe(0);
    expect(await b.exit).toBe(0);
  },
  TEST_MS,
);

test(
  "offline receiver with nobody nearby and a hanging relay fails fast with NETWORK",
  async () => {
    const start = Date.now();
    const b = startBridge({ server: HANGING });
    b.send({ t: "receive", code: "sapi-kuda-kerbau", dest: work, offline: true });
    expect(await b.waitFor("error")).toMatchObject({ code: "NETWORK", fatal: true });
    expect(Date.now() - start).toBeLessThan(FALLBACK_MAX_MS);
    expect(await b.exit).toBe(1);
  },
  TEST_MS,
);

/** Relay code from a sender bridge, while `nearby(np)` runs fake offline senders for its first word. */
async function relayCodeWith(nearby: (np: string) => Promise<() => void>) {
  const relay = startRelay({ rateCreatePerMin: 10_000, rateJoinPerMin: 10_000 });
  const a = startBridge({ server: relay.url });
  a.send({ t: "send", text: "via relay", offline: false });
  const { code } = await a.waitFor("code");
  const stop = await nearby(parseCode(code).nameplate);
  const b = startBridge({ server: relay.url });
  b.send({ t: "receive", code, dest: work, offline: true });
  await b.waitFor("offer");
  b.send({ t: "accept" });
  expect(await b.waitFor("done")).toMatchObject({ text: "via relay" });
  expect(b.events.some((e) => e.t === "mode")).toBe(false);
  expect(await a.exit).toBe(0);
  expect(await b.exit).toBe(0);
  stop();
  relay.stop();
}

test(
  "spoofed `here` pointing at a garbage server: the relay code still arrives via the relay",
  () =>
    relayCodeWith(async (np) => {
      const junk = createServer((s) => s.end("garbage\n"));
      await new Promise<void>((r) => junk.listen(0, "127.0.0.1", r));
      const spoof = await respondDiscovery(np, (junk.address() as { port: number }).port);
      return () => {
        spoof.close();
        junk.close();
      };
    }),
  TEST_MS,
);

test(
  "an offline sender nearby with the same first word (wrong code): the relay is still tried",
  () =>
    relayCodeWith(async (np) => {
      const other = createServer(async (sock) => {
        const mb = new SocketMailbox(sock, "send", np);
        await (await senderPake(mb, generateSecretWords()))().catch(() => undefined);
      });
      await new Promise<void>((r) => other.listen(0, r));
      const here = await respondDiscovery(np, (other.address() as { port: number }).port);
      return () => {
        here.close();
        other.close();
      };
    }),
  TEST_MS,
);

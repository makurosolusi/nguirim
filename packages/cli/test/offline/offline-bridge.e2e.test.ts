/**
 * Bridge ↔ bridge with the relay unreachable: `offline:true` pairs over the default discovery
 * (port 45678, this machine's interfaces) and moves the data over LAN; `offline:false` is unchanged.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256File, startBridge } from "../bridge/bridge.harness.ts";
import { unforcedTransport } from "./offline.harness.ts";

const TEST_MS = 60_000;
const MIB = 1024 * 1024;
const UNREACHABLE = new URL("http://127.0.0.1:1/"); // test-only: nothing listens on port 1

unforcedTransport();

let work: string;
beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "nguirim-offline-e2e-"));
});
afterAll(async () => {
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

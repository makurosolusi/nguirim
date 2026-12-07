/** Opt-in (NGUIRIM_BIG=1): a 1.9 GiB file through two bridges over LAN. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startRelay, withTransport } from "../transport/transport.harness.ts";
import { sha256File, startBridge } from "./bridge.harness.ts";

const BIG_BYTES = Math.floor(1.9 * 1024 ** 3);
const BIG_MS = 600_000;
let relay: ReturnType<typeof startRelay>;
let work: string;
beforeAll(async () => {
  relay = startRelay();
  work = await mkdtemp(join(tmpdir(), "nguirim-bridge-big-"));
});
afterAll(async () => {
  relay.stop();
  await rm(work, { recursive: true, force: true });
});

test.skipIf(process.env.NGUIRIM_BIG !== "1")(
  "1.9 GiB arrives with equal sha256",
  () =>
    withTransport("lan", async () => {
      const src = join(work, "big.bin");
      const chunk = crypto.getRandomValues(new Uint8Array(1024 * 1024));
      const w = Bun.file(src).writer();
      for (let n = 0; n < BIG_BYTES; n += chunk.length)
        w.write(chunk.subarray(0, Math.min(chunk.length, BIG_BYTES - n)));
      await w.end();
      const dest = join(work, "dest");
      const s = startBridge({ server: relay.url });
      s.send({ t: "send", paths: [src], offline: false });
      const { code } = await s.waitFor("code");
      const r = startBridge({ server: relay.url });
      r.send({ t: "receive", code, dest, offline: false });
      await r.waitFor("offer");
      r.send({ t: "accept" });
      const done = await r.waitFor("done");
      expect(done.items).toEqual([join(dest, "big.bin")]);
      expect(await sha256File(join(dest, "big.bin"))).toBe(await sha256File(src));
      expect(await s.exit).toBe(0);
    }),
  BIG_MS,
);

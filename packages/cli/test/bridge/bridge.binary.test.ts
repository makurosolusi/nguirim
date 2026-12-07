/** The compiled single-file binary speaks the bridge protocol over real pipes. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startRelay } from "../transport/transport.harness.ts";
import { spawnBridge, startBridge } from "./bridge.harness.ts";

const MAIN = resolve(import.meta.dir, "../../src/main.ts");
const COMPILE_MS = 60_000;
let relay: ReturnType<typeof startRelay>;
let work: string;
let binary: string;

beforeAll(async () => {
  relay = startRelay();
  work = await mkdtemp(join(tmpdir(), "nguirim-bridge-bin-"));
  binary = join(work, process.platform === "win32" ? "nguirim.exe" : "nguirim");
  const build = Bun.spawn(
    ["bun", "build", "--compile", "--minify", "--bytecode", MAIN, "--outfile", binary],
    {
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  if ((await build.exited) !== 0)
    throw new Error(`compile failed: ${await new Response(build.stderr).text()}`);
}, COMPILE_MS);
afterAll(async () => {
  relay.stop();
  await rm(work, { recursive: true, force: true });
});

test(
  "compiled binary: ready line, then a text transfer to an in-process bridge",
  async () => {
    const s = spawnBridge([binary], relay.url);
    expect(await s.waitFor("ready")).toMatchObject({ v: 1 });
    s.send({ t: "send", text: "from the binary", offline: false });
    const { code } = await s.waitFor("code");
    const r = startBridge({ server: relay.url });
    r.send({ t: "receive", code, dest: work, offline: false });
    await r.waitFor("offer");
    r.send({ t: "accept" });
    expect(await r.waitFor("done")).toMatchObject({ text: "from the binary" });
    expect(await s.exit).toBe(0);
    expect(s.stderr.join("")).toBe("");
  },
  COMPILE_MS,
);

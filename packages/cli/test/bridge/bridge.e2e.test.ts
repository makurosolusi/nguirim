/** Bridge against a real in-process relay: bridge↔bridge and bridge↔CLI, byte-compared with sha256. */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../../src/main.ts";
import { createTestRuntime, stderrText, stdoutText } from "../cli/cli.harness.ts";
import { startRelay, withTransport } from "../transport/transport.harness.ts";
import { fingerprint, readText, sha256File, spawnBridge, startBridge } from "./bridge.harness.ts";

const MAIN = resolve(import.meta.dir, "../../src/main.ts");
const TEST_MS = 30_000;
const MIB = 1024 * 1024;

let relay: ReturnType<typeof startRelay>;
let work: string;

beforeAll(async () => {
  relay = startRelay({ rateCreatePerMin: 10_000, rateJoinPerMin: 10_000 });
  work = await mkdtemp(join(tmpdir(), "nguirim-bridge-e2e-"));
});
afterAll(async () => {
  relay.stop();
  await rm(work, { recursive: true, force: true });
});

async function dir(name: string): Promise<string> {
  const d = join(work, `${name}-${crypto.randomUUID().slice(0, 8)}`);
  await mkdir(d);
  return d;
}

const bridge = () => startBridge({ server: relay.url });

/** Sender bridge for `paths`/`text`; resolves with the code. */
async function sendFrom(cmd: { paths: string[] } | { text: string }) {
  const b = bridge();
  b.send({ t: "send", ...cmd, offline: false });
  return { b, code: (await b.waitFor("code")).code };
}

/** Receiver bridge that has seen the offer. */
async function receiveInto(code: string, dest: string) {
  const b = bridge();
  b.send({ t: "receive", code, dest, offline: false });
  const { offer } = await b.waitFor("offer");
  return { b, offer };
}

async function randomFile(path: string, bytes: number) {
  const chunk = crypto.getRandomValues(new Uint8Array(MIB));
  const w = Bun.file(path).writer();
  for (let n = 0; n < bytes; n += MIB) w.write(chunk.subarray(0, Math.min(MIB, bytes - n)));
  await w.end();
}

async function makeTree(root: string) {
  await mkdir(join(root, "tree/sub/deep"), { recursive: true });
  await mkdir(join(root, "tree/empty"));
  await writeFile(
    join(root, "tree/sub/deep/r.bin"),
    crypto.getRandomValues(new Uint8Array(200_000)),
  );
  await writeFile(join(root, "tree/dir ünï file 🚀.txt"), "hi\n");
  await writeFile(join(root, "tree/zero.txt"), "");
}

/** A CLI process-equivalent: `nguirim -s relay <args>` in-process with the real transport. */
function cli(args: string[]) {
  const { rt, cap } = createTestRuntime(undefined as never, {
    loadTransport: () => import("../../src/transport/transport.env.ts"),
  });
  return { exit: run(["-s", relay.url.href, ...args], rt), cap };
}

async function cliSenderCode(c: ReturnType<typeof cli>): Promise<string> {
  for (let i = 0; i < 300; i++) {
    const m = /Code: (\S+)/.exec(stderrText(c.cap));
    if (m) return m[1] as string;
    await Bun.sleep(20);
  }
  throw new Error(`CLI sender printed no code: ${stderrText(c.cap)}`);
}

describe("bridge ↔ bridge", () => {
  for (const via of ["lan", "ws", "http"]) {
    test(
      `folder is byte-identical over ${via}`,
      () =>
        withTransport(via, async () => {
          const a = await dir("a");
          const dest = await dir("dest");
          await makeTree(a);
          const { b: s, code } = await sendFrom({ paths: [join(a, "tree")] });
          const { b: r, offer } = await receiveInto(code, dest);
          expect(offer).toMatchObject({ kind: "files", name: "tree" });
          r.send({ t: "accept" });
          const done = await r.waitFor("done");
          expect(done).toMatchObject({ via, items: [join(dest, "tree")] });
          expect(await fingerprint(join(dest, "tree"))).toEqual(await fingerprint(join(a, "tree")));
          expect([await r.exit, await s.exit]).toEqual([0, 0]);
          expect(await s.waitFor("done")).toMatchObject({ via });
        }),
      TEST_MS,
    );
  }

  test(
    "32 MiB file and a second file arrive with equal sha256 (two paths = '2 items')",
    async () => {
      const a = await dir("a");
      const dest = await dir("dest");
      await randomFile(join(a, "big.bin"), 32 * MIB);
      await writeFile(join(a, "small.txt"), "small");
      const { b: s, code } = await sendFrom({ paths: [join(a, "big.bin"), join(a, "small.txt")] });
      const { b: r, offer } = await receiveInto(code, dest);
      expect(offer.name).toBe("2 items");
      r.send({ t: "accept" });
      const done = await r.waitFor("done");
      expect(done.items?.sort()).toEqual([join(dest, "big.bin"), join(dest, "small.txt")]);
      expect(await sha256File(join(dest, "big.bin"))).toBe(await sha256File(join(a, "big.bin")));
      const last = [...r.events].reverse().find((e) => e.t === "event" && e.e.type === "progress");
      const progress = (last as { e: { bytes: number; total: number } }).e;
      expect(progress.bytes).toBe(progress.total); // the final one always passes the throttle
      expect(progress.total).toBeGreaterThan(32 * MIB);
      expect(await s.exit).toBe(0);
    },
    TEST_MS,
  );

  test("text under 1 MiB comes back inline; nothing is written", async () => {
    const dest = await dir("dest");
    const { b: s, code } = await sendFrom({ text: "grüße 🚀" });
    const { b: r } = await receiveInto(code, dest);
    r.send({ t: "accept" });
    expect(await r.waitFor("done")).toMatchObject({ text: "grüße 🚀" });
    expect(await readdir(dest)).toEqual([]);
    expect([await r.exit, await s.exit]).toEqual([0, 0]);
  });

  test(
    "progress is throttled: at most ~10 per second plus the final",
    async () => {
      const a = await dir("a");
      const dest = await dir("dest");
      await randomFile(join(a, "p.bin"), 24 * MIB);
      const { b: s, code } = await sendFrom({ paths: [join(a, "p.bin")] });
      const { b: r } = await receiveInto(code, dest);
      const t0 = Date.now();
      r.send({ t: "accept" });
      await r.waitFor("done");
      const seconds = Math.max(1, (Date.now() - t0) / 1000);
      const n = r.events.filter((e) => e.t === "event" && e.e.type === "progress").length;
      expect(n).toBeLessThanOrEqual(Math.ceil(seconds * 10) + 2);
      await s.exit;
    },
    TEST_MS,
  );

  test("decline: receiver done declined, sender fatal REJECTED, nothing written", async () => {
    const a = await dir("a");
    const dest = await dir("dest");
    await writeFile(join(a, "f.txt"), "data");
    const { b: s, code } = await sendFrom({ paths: [join(a, "f.txt")] });
    const { b: r } = await receiveInto(code, dest);
    r.send({ t: "decline" });
    expect(await r.waitFor("done")).toEqual({ t: "done", declined: true });
    expect(await s.waitFor("error")).toMatchObject({ code: "REJECTED", fatal: true });
    expect([await r.exit, await s.exit]).toEqual([0, 1]);
    expect(await readdir(dest)).toEqual([]);
  });

  test("wrong code: receiver fatal WRONG_CODE, exit 1, no offer", async () => {
    const { b: s, code } = await sendFrom({ text: "x" });
    const [np, w2, w3] = code.split("-") as [string, string, string];
    const r = bridge();
    r.send({ t: "receive", code: `${np}-${w3}-${w2}`, dest: await dir("dest"), offline: false });
    expect(await r.waitFor("error")).toMatchObject({ code: "WRONG_CODE", fatal: true });
    expect(await r.exit).toBe(1);
    expect(r.events.some((e) => e.t === "offer")).toBe(false);
    s.eof();
    await s.exit;
  });

  test(
    "cancel mid-stream leaves no files, not even temp folders",
    () =>
      withTransport("ws", async () => {
        const a = await dir("a");
        const dest = await dir("dest");
        await randomFile(join(a, "big.bin"), 96 * MIB);
        // The sender is a real child process: an aborted sender leaves its source file open until
        // exit, which would trip the GC check of this process.
        const s = spawnBridge(["bun", MAIN], relay.url, { NGUIRIM_TRANSPORT: "ws" });
        s.send({ t: "send", paths: [join(a, "big.bin")], offline: false });
        const { code } = await s.waitFor("code");
        const { b: r } = await receiveInto(code, dest);
        r.send({ t: "accept" });
        await r.waitFor("event", (e) => e.e.type === "progress" && e.e.bytes > 0);
        r.send({ t: "cancel" });
        expect(await r.waitFor("done")).toEqual({ t: "done", cancelled: true });
        expect(await r.exit).toBe(0);
        expect(await readdir(dest)).toEqual([]);
        s.eof();
        // The sender either saw our EOF first (cancelled) or the peer's abort first (fatal error).
        const sentExit = await s.exit;
        expect(s.events.at(-1)).toMatchObject(
          sentExit === 0 ? { t: "done", cancelled: true } : { t: "error", fatal: true },
        );
        expect(s.stderr.join("")).toBe("");
      }),
    TEST_MS,
  );

  test(
    "text over 1 MiB is saved as text.txt, auto-renamed on the second run",
    async () => {
      const dest = await dir("dest");
      const big = "a".repeat(1024 * 1024 + 1);
      // The command caps text at 1 MiB, so a CLI sender provides the oversized text.
      for (const name of ["text.txt", "text (1).txt"]) {
        const c = cli(["send", "-t", "-q", big]);
        const code = await cliSenderCode(c);
        const { b: r } = await receiveInto(code, dest);
        r.send({ t: "accept" });
        expect((await r.waitFor("done")).items).toEqual([join(dest, name)]);
        expect(await c.exit).toBe(0);
      }
      expect((await readText(join(dest, "text (1).txt"))).length).toBe(big.length);
      expect((await readdir(dest)).sort()).toEqual(["text (1).txt", "text.txt"]);
    },
    TEST_MS,
  );
});

describe("bridge ↔ CLI", () => {
  test(
    "bridge sends a folder, CLI receives it",
    async () => {
      const a = await dir("a");
      const dest = await dir("dest");
      await makeTree(a);
      const { b: s, code } = await sendFrom({ paths: [join(a, "tree")] });
      const c = cli(["-o", dest, code]);
      expect(await c.exit).toBe(0);
      expect(await fingerprint(join(dest, "tree"))).toEqual(await fingerprint(join(a, "tree")));
      expect(await s.exit).toBe(0);
    },
    TEST_MS,
  );

  test("bridge sends text, CLI prints it", async () => {
    const { b: s, code } = await sendFrom({ text: "hello cli" });
    const c = cli([code]);
    expect(await c.exit).toBe(0);
    expect(stdoutText(c.cap)).toContain("hello cli");
    expect(await s.exit).toBe(0);
  });

  test(
    "CLI sends a file, bridge receives it",
    async () => {
      const a = await dir("a");
      const dest = await dir("dest");
      await randomFile(join(a, "f.bin"), 8 * MIB);
      const c = cli(["send", join(a, "f.bin")]);
      const { b: r, offer } = await receiveInto(await cliSenderCode(c), dest);
      expect(offer).toMatchObject({ kind: "files", name: "f.bin", fileCount: 1 });
      r.send({ t: "accept" });
      expect((await r.waitFor("done")).items).toEqual([join(dest, "f.bin")]);
      expect(await sha256File(join(dest, "f.bin"))).toBe(await sha256File(join(a, "f.bin")));
      expect(await c.exit).toBe(0);
    },
    TEST_MS,
  );

  test(
    "CLI sends a folder, bridge receives it",
    async () => {
      const a = await dir("a");
      const dest = await dir("dest");
      await makeTree(a);
      const c = cli(["send", join(a, "tree")]);
      const { b: r } = await receiveInto(await cliSenderCode(c), dest);
      r.send({ t: "accept" });
      await r.waitFor("done");
      expect(await fingerprint(join(dest, "tree"))).toEqual(await fingerprint(join(a, "tree")));
      expect(await c.exit).toBe(0);
    },
    TEST_MS,
  );

  test("CLI sends text, bridge returns it inline", async () => {
    const c = cli(["send", "-t", "from the cli"]);
    const { b: r } = await receiveInto(await cliSenderCode(c), await dir("dest"));
    r.send({ t: "accept" });
    expect(await r.waitFor("done")).toMatchObject({ text: "from the cli" });
    expect(await c.exit).toBe(0);
  });
});

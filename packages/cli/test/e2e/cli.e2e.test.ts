/** Black-box e2e: spawns the real CLI (`bun src/main.ts`) as two devices against an in-process relay. */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { startRelay } from "../transport/transport.harness.ts";

const MAIN = resolve(import.meta.dir, "../../src/main.ts");
const FAIL_FAST_MS = 15_000;

let relay: ReturnType<typeof startRelay>;
let work: string;

beforeAll(async () => {
  // High limits: the suite creates many rooms from one IP within a minute.
  relay = startRelay({ rateCreatePerMin: 10_000, rateJoinPerMin: 10_000 });
  work = await mkdtemp(join(tmpdir(), "nguirim-e2e-"));
});
afterAll(async () => {
  relay.stop();
  await rm(work, { recursive: true, force: true });
});

/** A fresh empty "device" directory. */
async function device(name: string): Promise<string> {
  const dir = join(work, `${name}-${crypto.randomUUID().slice(0, 8)}`);
  await mkdir(dir);
  return dir;
}

function spawnCli(args: string[], cwd: string, transport?: string) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    NGUIRIM_SERVER: relay.url.href,
    NGUIRIM_TRANSPORT: transport,
  };
  return Bun.spawn(["bun", MAIN, ...args], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
}

/** Starts a sender and resolves once it printed its code. */
async function startSender(args: string[], cwd: string, transport?: string) {
  const proc = spawnCli(["send", ...args], cwd, transport);
  const reader = proc.stderr.getReader();
  let err = "";
  let code: string | undefined;
  while (!code) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`sender exited before printing a code: ${err}`);
    err += new TextDecoder().decode(value);
    code = /Code: (\S+)/.exec(err)?.[1];
  }
  // Keep draining stderr so the sender never blocks on a full pipe.
  const rest = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return err;
      err += new TextDecoder().decode(value);
    }
  })();
  return { proc, code, stderr: () => rest };
}

async function receive(args: string[], cwd: string, transport?: string) {
  const proc = spawnCli(args, cwd, transport);
  const [out, err, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out, err, exit };
}

/** Sorted "D path" / "F path sha" lines: a comparable fingerprint of a tree. */
async function fingerprint(root: string, rel = ""): Promise<string[]> {
  const lines: string[] = [];
  for (const e of (await readdir(join(root, rel), { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const p = join(rel, e.name);
    if (e.isDirectory()) lines.push(`D ${p}`, ...(await fingerprint(root, p)));
    else
      lines.push(
        `F ${p} ${createHash("sha256")
          .update(new Uint8Array(await readFile(join(root, p))))
          .digest("hex")}`,
      );
  }
  return lines;
}

async function makeTree(root: string) {
  await mkdir(join(root, "tree/sub/deep"), { recursive: true });
  await mkdir(join(root, "tree/empty"));
  await mkdir(join(root, "tree/dir ünï/日本"), { recursive: true });
  await writeFile(
    join(root, "tree/sub/deep/r.bin"),
    crypto.getRandomValues(new Uint8Array(200_000)),
  );
  await writeFile(join(root, "tree/dir ünï/日本/файл 🚀.txt"), "hi\n");
  await writeFile(join(root, "tree/zero.txt"), "");
  await writeFile(join(root, "tree/top.txt"), "top\n");
}

describe("cli e2e (real processes, in-process relay)", () => {
  for (const transport of ["lan", "ws", "http"]) {
    test(
      `folder round trip is byte-identical over ${transport}`,
      async () => {
        const a = await device("send");
        const b = await device("recv");
        await makeTree(a);
        const sender = await startSender(["tree"], a, transport);
        const r = await receive([sender.code], b, transport);
        expect(r.exit).toBe(0);
        expect(await sender.proc.exited).toBe(0);
        expect(await fingerprint(join(b, "tree"))).toEqual(await fingerprint(join(a, "tree")));
      },
      FAIL_FAST_MS,
    );
  }

  test(
    "existing name is auto-renamed to 'x (1)', then 'x (2)', without a prompt",
    async () => {
      const a = await device("send");
      const b = await device("recv");
      await writeFile(join(a, "note.txt"), "new\n");
      await writeFile(join(b, "note.txt"), "old\n");
      for (let i = 0; i < 2; i++) {
        const s = await startSender(["note.txt"], a);
        expect((await receive([s.code], b)).exit).toBe(0);
        await s.proc.exited;
      }
      expect((await readdir(b)).sort()).toEqual(["note (1).txt", "note (2).txt", "note.txt"]);
      expect(await readFile(join(b, "note.txt"), "utf8")).toBe("old\n");
      expect(await readFile(join(b, "note (2).txt"), "utf8")).toBe("new\n");
    },
    FAIL_FAST_MS,
  );

  test(
    "--force overwrites the existing file",
    async () => {
      const a = await device("send");
      const b = await device("recv");
      await writeFile(join(a, "note.txt"), "new\n");
      await writeFile(join(b, "note.txt"), "old\n");
      const s = await startSender(["note.txt"], a);
      expect((await receive(["--force", s.code], b)).exit).toBe(0);
      await s.proc.exited;
      expect(await readdir(b)).toEqual(["note.txt"]);
      expect(await readFile(join(b, "note.txt"), "utf8")).toBe("new\n");
    },
    FAIL_FAST_MS,
  );

  test(
    "one word wrong: both sides fail with exit 3 and nothing is written",
    async () => {
      const a = await device("send");
      const b = await device("recv");
      await writeFile(join(a, "n.txt"), "secret\n");
      const s = await startSender(["n.txt"], a);
      const [w1, w2] = s.code.split("-");
      // "sapi" is a real wordlist word; pick another if it happens to be the right one.
      const wrong = `${w1}-${w2}-${s.code.endsWith("-sapi") ? "kuda" : "sapi"}`;
      const r = await receive([wrong], b);
      expect(r.exit).toBe(3);
      expect(r.err).toContain("Wrong code");
      expect(await s.proc.exited).toBe(3);
      expect(await readdir(b)).toEqual([]);
    },
    FAIL_FAST_MS,
  );

  test(
    "one letter off in a word is autocorrected",
    async () => {
      const a = await device("send");
      const b = await device("recv");
      await writeFile(join(a, "n.txt"), "ok\n");
      const s = await startSender(["n.txt"], a);
      const [w1, ...rest] = s.code.split("-");
      const r = await receive([[`${w1}x`, ...rest].join("-")], b);
      expect(r.exit).toBe(0);
      expect(await readFile(join(b, "n.txt"), "utf8")).toBe("ok\n");
      await s.proc.exited;
    },
    FAIL_FAST_MS,
  );

  test("Ctrl-C on the sender mid-transfer fails the receiver cleanly, no temp files left", async () => {
    const a = await device("send");
    const b = await device("recv");
    await writeFile(join(a, "big.bin"), new Uint8Array(300 * 1024 * 1024));
    const s = await startSender(["big.bin"], a, "lan");
    const recv = receive([s.code], b, "lan");
    // Wait until bytes are flowing (a temp dir exists in the destination) instead of sleeping.
    for (let i = 0; i < 200 && (await readdir(b)).length === 0; i++) await Bun.sleep(25);
    s.proc.kill("SIGINT");
    expect((await recv).exit).not.toBe(0);
    expect(await s.proc.exited).toBe(130);
    const left = await readdir(b);
    expect(left.filter((n) => n.startsWith(".nguirim-tmp-"))).toEqual([]);
    expect(left).not.toContain("big.bin");
    await rm(join(a, "big.bin"));
  }, 30_000);

  // BUG (QA/report.md #1): offer.bytes is the tar size (headers + padding), not the content size.
  test(
    "receiver announces the real content size of a tiny file",
    async () => {
      const a = await device("send");
      const b = await device("recv");
      await writeFile(join(a, "tiny.txt"), "a\n");
      const s = await startSender(["tiny.txt"], a);
      const r = await receive([s.code], b);
      await s.proc.exited;
      expect(r.err).toContain("Receiving tiny.txt (2 B)");
      expect((await stat(join(b, "tiny.txt"))).size).toBe(2);
    },
    FAIL_FAST_MS,
  );
});

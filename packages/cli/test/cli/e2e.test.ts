import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../../src/main.ts";
import {
  createFakeTransport,
  createTestRuntime,
  decodeChunks,
  stderrText,
  stdoutText,
  TEST_CODE,
} from "./cli.harness.ts";

let work: string;
let src: string;
let dest: string;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "nguirim-e2e-"));
  src = join(work, "src");
  dest = join(work, "dest");
  await mkdir(src);
  await mkdir(dest);
});
afterEach(() => rm(work, { recursive: true, force: true }));

/** Runs sender and receiver wired through the fake transport; returns both outcomes. */
async function transfer(opts: {
  sendArgs: string[];
  recvArgs?: string[];
  sendRt?: Parameters<typeof createTestRuntime>[1];
  recvRt?: Parameters<typeof createTestRuntime>[1];
}) {
  const fake = createFakeTransport();
  const s = createTestRuntime(fake.transport, { cwd: src, ...opts.sendRt });
  const r = createTestRuntime(fake.transport, { cwd: dest, ...opts.recvRt });
  const [sendExit, recvExit] = await Promise.all([
    run(opts.sendArgs, s.rt),
    run(opts.recvArgs ?? [TEST_CODE], r.rt),
  ]);
  return { fake, s, r, sendExit, recvExit };
}

describe("text", () => {
  test("send -t text arrives on the receiver's stdout, unchanged when not a TTY", async () => {
    const { r, s, sendExit, recvExit } = await transfer({
      sendArgs: ["send", "-t", "hello", "wörld"],
    });
    expect([sendExit, recvExit]).toEqual([0, 0]);
    expect(stdoutText(r.cap)).toBe("hello wörld");
    expect(stderrText(s.cap)).toContain(`Code: ${TEST_CODE}`);
    expect(stderrText(s.cap)).toContain(`On the other device run: nguirim ${TEST_CODE}`);
    expect(stderrText(s.cap)).toContain("Sent text (12 B) via LAN.");
  });

  test("receiver accepts the code as three separate, differently cased words", async () => {
    const { r, fake, recvExit } = await transfer({
      sendArgs: ["send", "-t", "x"],
      recvArgs: ["SAPI", "kuda", "kerbau"],
    });
    expect(recvExit).toBe(0);
    expect(fake.log.receiveCodes).toEqual([TEST_CODE]);
    expect(stdoutText(r.cap)).toBe("x");
  });

  test("piped stdin is sent as text; explicit paths beat stdin", async () => {
    const stdin = { isTTY: false, stream: () => new Blob(["from stdin"]).stream() };
    const piped = await transfer({ sendArgs: ["send"], sendRt: { stdin } });
    expect(stdoutText(piped.r.cap)).toBe("from stdin");

    await writeFile(join(src, "a.txt"), "file wins");
    const beaten = await transfer({ sendArgs: ["send", "a.txt"], sendRt: { stdin } });
    expect(beaten.fake.log.offer?.kind).toBe("files");
    expect(await readFile(join(dest, "a.txt"), "utf8")).toBe("file wins");
  });

  test("send -t with no words reads stdin", async () => {
    const stdin = { isTTY: false, stream: () => new Blob(["via -t"]).stream() };
    const { r } = await transfer({ sendArgs: ["send", "-t"], sendRt: { stdin } });
    expect(stdoutText(r.cap)).toBe("via -t");
  });

  test("send with no args and a TTY stdin exits 2 with a hint", async () => {
    const fake = createFakeTransport();
    const { rt, cap } = createTestRuntime(fake.transport);
    expect(await run(["send"], rt)).toBe(2);
    expect(stderrText(cap)).toMatch(/^nguirim: Nothing to send/);
  });

  test("send -c reads the clipboard; receive -c writes it", async () => {
    let copied = "";
    const { r, recvExit } = await transfer({
      sendArgs: ["send", "-c"],
      recvArgs: ["-c", TEST_CODE],
      sendRt: { clipboard: { read: async () => "clip text", write: async () => {} } },
      recvRt: {
        clipboard: {
          read: async () => "",
          write: async (t) => {
            copied = t;
          },
        },
      },
    });
    expect(recvExit).toBe(0);
    expect(copied).toBe("clip text");
    expect(stdoutText(r.cap)).toBe("");
  });

  test("strips control characters only when stdout is a TTY", async () => {
    const evil = "ok\u001b[31mred\u0007\ttab\nline";
    const plain = await transfer({ sendArgs: ["send", "-t", evil] });
    expect(stdoutText(plain.r.cap)).toBe(evil);

    const cap: Uint8Array[] = [];
    const shown = await transfer({
      sendArgs: ["send", "-t", evil],
      recvRt: {
        out: {
          isTTY: true,
          write: async (c) =>
            void cap.push(typeof c === "string" ? new TextEncoder().encode(c) : c),
        },
      },
    });
    expect(shown.recvExit).toBe(0);
    expect(decodeChunks(cap)).toBe("ok[31mred\ttab\nline\n");
  });
});

describe("files", () => {
  test("a folder lands in cwd as that folder; a second run auto-renames", async () => {
    await mkdir(join(src, "photos", "sub"), { recursive: true });
    await writeFile(join(src, "photos", "a.jpg"), "AAA");
    await writeFile(join(src, "photos", "sub", "b.jpg"), "BB");

    const first = await transfer({ sendArgs: ["send", "photos"] });
    expect([first.sendExit, first.recvExit]).toEqual([0, 0]);
    expect(await readFile(join(dest, "photos", "sub", "b.jpg"), "utf8")).toBe("BB");
    expect(stderrText(first.r.cap)).toContain("Receiving photos (");
    expect(stderrText(first.r.cap)).toContain("Saved photos");
    expect(stderrText(first.s.cap)).toContain("Sent 2 files");

    const second = await transfer({ sendArgs: ["send", "photos"] });
    expect(second.recvExit).toBe(0);
    expect(stderrText(second.r.cap)).toContain("Saved photos (1)");
    expect(await readFile(join(dest, "photos (1)", "a.jpg"), "utf8")).toBe("AAA");
  });

  test("an existing file becomes 'x (1).txt'; --force overwrites", async () => {
    await writeFile(join(src, "x.txt"), "new");
    await writeFile(join(dest, "x.txt"), "old");
    const renamed = await transfer({ sendArgs: ["send", "x.txt"] });
    expect(renamed.recvExit).toBe(0);
    expect(stderrText(renamed.r.cap)).toContain("Saved x (1).txt");
    expect(await readFile(join(dest, "x.txt"), "utf8")).toBe("old");
    expect(await readFile(join(dest, "x (1).txt"), "utf8")).toBe("new");

    const forced = await transfer({
      sendArgs: ["send", "x.txt"],
      recvArgs: ["--force", TEST_CODE],
    });
    expect(forced.recvExit).toBe(0);
    expect(await readFile(join(dest, "x.txt"), "utf8")).toBe("new");
    expect((await readdir(dest)).sort()).toEqual(["x (1).txt", "x.txt"]);
  });

  test("several paths are offered as 'N items' and -o picks the folder", async () => {
    await writeFile(join(src, "a.txt"), "1");
    await writeFile(join(src, "b.txt"), "2");
    const out = join(work, "elsewhere");
    const { fake, recvExit } = await transfer({
      sendArgs: ["send", "a.txt", "b.txt"],
      recvArgs: ["-o", out, TEST_CODE],
    });
    expect(recvExit).toBe(0);
    expect(fake.log.offer).toMatchObject({ kind: "files", name: "2 items", fileCount: 2 });
    expect((await readdir(out)).sort()).toEqual(["a.txt", "b.txt"]);
  });

  test("files extract to cwd even when stdout is not a TTY, keeping stdout clean", async () => {
    await writeFile(join(src, "q.txt"), "q");
    const { r } = await transfer({ sendArgs: ["send", "q.txt"] });
    expect(stdoutText(r.cap)).toBe("");
    expect(await readFile(join(dest, "q.txt"), "utf8")).toBe("q");
  });

  test("missing file exits 2 with a one-sentence message", async () => {
    const fake = createFakeTransport();
    const { rt, cap } = createTestRuntime(fake.transport, { cwd: src });
    expect(await run(["send", "nope.txt"], rt)).toBe(2);
    expect(stderrText(cap)).toMatch(/^nguirim: .*nope\.txt/);
  });

  test("not enough free disk space rejects the sender and exits 1", async () => {
    const fake = createFakeTransport();
    const sender = createTestRuntime(fake.transport);
    // Offer larger than any disk; the sender side is driven directly through the transport.
    const session = await fake.transport.startSend({ server: new URL("http://x") });
    const sending = session
      .transfer({ kind: "files", name: "huge", fileCount: 1, bytes: 2 ** 60 }, () =>
        new Blob([]).stream(),
      )
      .catch(() => {});
    const r = createTestRuntime(fake.transport, { cwd: dest });
    expect(await run([TEST_CODE], r.rt)).toBe(1);
    await sending;
    expect(fake.log.rejected).toBe(true);
    expect(stderrText(r.cap)).toMatch(/Not enough free disk space/);
    expect(sender.cap.err).toEqual([]);
  });
});

describe("--ask", () => {
  test("default never prompts", async () => {
    let asked = 0;
    const { recvExit } = await transfer({
      sendArgs: ["send", "-t", "hi"],
      recvRt: {
        ask: async () => {
          asked++;
          return true;
        },
      },
    });
    expect(recvExit).toBe(0);
    expect(asked).toBe(0);
  });

  test("--ask prompts, yes receives", async () => {
    const questions: string[] = [];
    const { r, recvExit } = await transfer({
      sendArgs: ["send", "-t", "hi"],
      recvArgs: ["--ask", TEST_CODE],
      recvRt: {
        ask: async (q) => {
          questions.push(q);
          return true;
        },
      },
    });
    expect(recvExit).toBe(0);
    expect(questions).toEqual(["Receive text (2 B)? [Y/n] "]);
    expect(stdoutText(r.cap)).toBe("hi");
  });

  test("--ask no rejects the sender and exits 5", async () => {
    const { fake, recvExit, r } = await transfer({
      sendArgs: ["send", "-t", "hi"],
      recvArgs: ["--ask", TEST_CODE],
      recvRt: { ask: async () => false },
    });
    expect(recvExit).toBe(5);
    expect(fake.log.rejected).toBe(true);
    expect(stdoutText(r.cap)).toBe("");
  });
});

describe("quiet and errors", () => {
  test("-q keeps the code but drops the done line", async () => {
    const { s } = await transfer({
      sendArgs: ["send", "-q", "-t", "hi"],
      recvArgs: ["-q", TEST_CODE],
    });
    expect(stderrText(s.cap)).toContain("Code:");
    expect(stderrText(s.cap)).not.toContain("Sent");
  });

  test("a wrong word shows the code error and exits 2", async () => {
    const fake = createFakeTransport();
    const { rt, cap } = createTestRuntime(fake.transport);
    expect(await run(["sapi", "kuda", "qqqqqq"], rt)).toBe(2);
    expect(stderrText(cap)).toBe("nguirim: Unknown word 'qqqqqq'\n");
  });

  test("Ctrl-C (aborted signal) exits 130", async () => {
    const abort = new AbortController();
    const { rt } = createTestRuntime(
      {
        startSend: async () => {
          abort.abort();
          throw new Error("aborted");
        },
        startReceive: async () => {
          throw new Error("unused");
        },
      },
      { signal: abort.signal },
    );
    expect(await run(["send", "-t", "x"], rt)).toBe(130);
  });
});

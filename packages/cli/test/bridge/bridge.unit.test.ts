import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createEmitter,
  errorEvent,
  ProtocolViolation,
  parseCommand,
  readLines,
} from "../../src/bridge/bridge.protocol.ts";
import { CliError } from "../../src/io/exit.service.ts";
import { createFakeTransport } from "../cli/cli.harness.ts";
import { abortable, startBridge } from "./bridge.harness.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const streamOf = (...chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(ch);
      c.close();
    },
  });
async function lines(s: ReadableStream<Uint8Array>, max?: number) {
  const out: string[] = [];
  for await (const l of readLines(s, max)) out.push(l);
  return out;
}

describe("readLines", () => {
  test("joins lines split across chunks, incl. multibyte characters", async () => {
    const all = bytes('{"a":"日本"}\n{"b":2}\n');
    expect(await lines(streamOf(all.slice(0, 8), all.slice(8, 20), all.slice(20)))).toEqual([
      '{"a":"日本"}',
      '{"b":2}',
    ]);
  });
  test("a final line without newline is kept; blank lines are skipped", async () => {
    expect(await lines(streamOf(bytes("a\n\n  \nb")))).toEqual(["a", "b"]);
  });
  test("a line over the cap is a protocol violation, with or without a newline", async () => {
    expect(lines(streamOf(bytes("x".repeat(20))), 10)).rejects.toBeInstanceOf(ProtocolViolation);
    expect(lines(streamOf(bytes(`${"x".repeat(20)}\n`)), 10)).rejects.toBeInstanceOf(
      ProtocolViolation,
    );
  });
});

describe("parseCommand", () => {
  const ok = (o: object) => parseCommand(JSON.stringify(o));
  test("accepts every command shape", () => {
    expect(ok({ t: "send", paths: ["/a"], offline: true })).toEqual({
      ok: true,
      cmd: { t: "send", paths: ["/a"], offline: true },
    });
    expect(ok({ t: "send", text: "hi" })).toMatchObject({ ok: true, cmd: { offline: false } });
    expect(ok({ t: "receive", code: "a-b-c", dest: "/d" })).toMatchObject({ ok: true });
    expect(ok({ t: "plan", paths: ["C:\\x"] })).toMatchObject({ ok: true });
    for (const t of ["accept", "decline", "cancel", "probe"] as const)
      expect(ok({ t })).toEqual({ ok: true, cmd: { t } });
  });
  test("rejects malformed commands with a message, never throws", () => {
    for (const bad of [
      "nope",
      "[]",
      "null",
      JSON.stringify({ t: "wat" }),
      JSON.stringify({ t: "send", paths: ["rel/path"] }),
      JSON.stringify({ t: "send", paths: [] }),
      JSON.stringify({ t: "send", text: "" }),
      JSON.stringify({ t: "send", text: "x".repeat(1024 * 1024 + 1) }),
      JSON.stringify({ t: "receive", code: "a-b-c", dest: "relative" }),
      JSON.stringify({ t: "receive", dest: "/d" }),
      JSON.stringify({ t: "plan", paths: [1] }),
    ])
      expect(parseCommand(bad)).toMatchObject({ ok: false });
  });
  test("unknown extra fields are ignored", () => {
    expect(ok({ t: "cancel", future: 1 })).toEqual({ ok: true, cmd: { t: "cancel" } });
  });
});

describe("emitter", () => {
  const progress = (bytes: number, total = 100) => ({ type: "progress" as const, bytes, total });
  test("throttles progress to one per interval but always passes the final one", async () => {
    const written: string[] = [];
    let t = 0;
    const em = createEmitter(
      async (l) => void written.push(l),
      () => {},
      () => t,
    );
    for (let i = 1; i < 100; i++) {
      t += 10; // 99 events over ~1 s => about 10 pass
      em.transfer(progress(i));
    }
    em.transfer(progress(100));
    await em.flush();
    expect(written.length).toBeGreaterThanOrEqual(9);
    expect(written.length).toBeLessThanOrEqual(12);
    expect(written.at(-1)).toContain('"bytes":100');
  });
  test("non-progress events are never dropped; order is kept", async () => {
    const written: string[] = [];
    const em = createEmitter(
      async (l) => void written.push(l),
      () => {},
    );
    em.transfer({ type: "connected" });
    em.transfer({ type: "transport", via: "ws" });
    em.emit({ t: "done" });
    await em.flush();
    expect(written.map((l) => JSON.parse(l).t)).toEqual(["event", "event", "done"]);
  });
  test("a failing write reports once per failure and does not break later writes", async () => {
    const errs: unknown[] = [];
    let n = 0;
    const em = createEmitter(
      async () => {
        if (n++ === 0) throw new Error("EPIPE");
      },
      (e) => errs.push(e),
    );
    em.emit({ t: "done" });
    em.emit({ t: "done" });
    await em.flush();
    expect(errs).toHaveLength(1);
    expect(n).toBe(2);
  });
});

describe("errorEvent", () => {
  test("keeps TransferError/CliError codes, maps others to INTERNAL", () => {
    expect(errorEvent(new CliError("NETWORK", "down"), true)).toEqual({
      t: "error",
      code: "NETWORK",
      message: "down",
      fatal: true,
    });
    expect(errorEvent(new Error("boom"), false)).toMatchObject({ code: "INTERNAL", fatal: false });
  });
});

describe("bridge process (fake transport)", () => {
  const pair = () => {
    const transport = abortable(createFakeTransport().transport);
    return [startBridge({ transport }), startBridge({ transport })] as const;
  };
  const server = new URL("http://127.0.0.1:1"); // never dialled with a fake transport

  test("first line is ready with the protocol version and CLI version", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    const ready = await b.waitFor("ready");
    expect(ready.v).toBe(1);
    expect(ready.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(b.events[0]).toBe(ready);
    b.eof();
    expect(await b.exit).toBe(0);
  });

  test("text goes sender to receiver after accept; exit codes are 0", async () => {
    const [a, b] = pair();
    a.send({ t: "send", text: "héllo", offline: false });
    const { code, offline } = await a.waitFor("code");
    expect(offline).toBe(false);
    b.send({ t: "receive", code, dest: tmpdir(), offline: false });
    expect((await b.waitFor("offer")).offer).toMatchObject({ kind: "text", bytes: 6 });
    b.send({ t: "accept" });
    expect(await b.waitFor("done")).toMatchObject({ text: "héllo" });
    expect(await b.exit).toBe(0);
    expect(await a.exit).toBe(0);
    expect(a.stderr.join("") + b.stderr.join("")).toBe("");
  });

  test("decline reports declined and exits 0; a second answer is ignored", async () => {
    const [a, b] = pair();
    a.send({ t: "send", text: "x", offline: false });
    const { code } = await a.waitFor("code");
    b.send({ t: "receive", code, dest: tmpdir(), offline: false });
    await b.waitFor("offer");
    b.send({ t: "decline" });
    b.send({ t: "accept" });
    expect(await b.waitFor("done")).toEqual({ t: "done", declined: true });
    expect(await b.exit).toBe(0);
    await a.exit;
  });

  test("accept before an offer and junk lines are non-fatal BAD_COMMAND", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    b.send({ t: "accept" });
    b.send("not json");
    b.send('{"t":"dance"}');
    await b.waitFor("error", () => b.events.filter((e) => e.t === "error").length === 3);
    for (const e of b.events.filter((e) => e.t === "error"))
      expect(e).toMatchObject({ code: "BAD_COMMAND", fatal: false });
    b.eof();
    expect(await b.exit).toBe(0);
  });

  test("stdin EOF cancels a waiting sender: done cancelled, exit 0", async () => {
    const [a] = pair();
    a.send({ t: "send", text: "x", offline: false });
    await a.waitFor("code");
    a.eof();
    expect(await a.waitFor("done")).toEqual({ t: "done", cancelled: true });
    expect(await a.exit).toBe(0);
  });

  test("cancel command ends the process with done cancelled", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    b.send({ t: "receive", code: "sapi-kuda-kerbau", dest: tmpdir(), offline: false });
    await Bun.sleep(20);
    b.send({ t: "cancel" });
    expect(await b.waitFor("done")).toEqual({ t: "done", cancelled: true });
    expect(await b.exit).toBe(0);
  });

  test("a second transfer is a protocol violation: fatal BAD_COMMAND, exit 2", async () => {
    const [a] = pair();
    a.send({ t: "send", text: "x", offline: false });
    await a.waitFor("code");
    a.send({ t: "send", text: "y", offline: false });
    expect(await a.waitFor("error")).toMatchObject({ code: "BAD_COMMAND", fatal: true });
    expect(await a.exit).toBe(2);
  });

  test("an oversized stdin line is fatal BAD_COMMAND, exit 2", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    b.send("x".repeat(4 * 1024 * 1024 + 10));
    expect(await b.waitFor("error")).toMatchObject({ code: "BAD_COMMAND", fatal: true });
    expect(await b.exit).toBe(2);
  });

  test("a bad code is a fatal error with exit 1", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    b.send({ t: "receive", code: "nonsense", dest: tmpdir(), offline: false });
    expect(await b.waitFor("error")).toMatchObject({ code: "BAD_REQUEST", fatal: true });
    expect(await b.exit).toBe(1);
  });

  test("plan reports per-path sizes and exits 0", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bridge-plan-"));
    try {
      await mkdir(join(dir, "d/sub"), { recursive: true });
      await writeFile(join(dir, "d/a.txt"), "12345");
      await writeFile(join(dir, "d/sub/b.txt"), "123");
      await writeFile(join(dir, "f.bin"), "xx");
      const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
      b.send({ t: "plan", paths: [join(dir, "d"), join(dir, "f.bin")] });
      const plan = await b.waitFor("plan");
      expect(plan.items).toEqual([
        { path: join(dir, "d"), name: "d", kind: "dir", bytes: 8, fileCount: 2 },
        { path: join(dir, "f.bin"), name: "f.bin", kind: "file", bytes: 2, fileCount: 1 },
      ]);
      expect([plan.bytes, plan.fileCount]).toEqual([10, 3]);
      expect(await b.exit).toBe(0);
      expect(await readdir(dir)).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("plan of a missing path is a fatal error, exit 1", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    b.send({ t: "plan", paths: ["/definitely/not/here"] });
    expect(await b.waitFor("error")).toMatchObject({ fatal: true });
    expect(await b.exit).toBe(1);
  });

  test("probe reports the shape and exits 0", async () => {
    const b = startBridge({ server, transport: abortable(createFakeTransport().transport) });
    b.send({ t: "probe" });
    const p = await b.waitFor("probe");
    expect(["ok", "blocked", "error"]).toContain(p.multicast);
    expect(["ok", "error"]).toContain(p.listen);
    expect(await b.exit).toBe(0);
  }, 10_000);
});

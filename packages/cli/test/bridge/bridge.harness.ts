/** Runs `nguirim bridge` in-process with a controllable stdin and parsed stdout events. */

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { BridgeCommand, BridgeEvent } from "@nguirim/core";
import { run } from "../../src/main.ts";
import type { Transport } from "../../src/transport/transport.env.ts";
import { createTestRuntime } from "../cli/cli.harness.ts";

const WAIT_MS = 15_000;

/** Makes the shared fake transport honour the abort signal like the real one does. */
export function abortable(inner: Transport): Transport {
  const gate = (signal: AbortSignal | undefined): Promise<never> =>
    new Promise((_, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  return {
    async startSend(opts) {
      const s = await inner.startSend(opts);
      return {
        code: s.code,
        transfer: (offer, payload) => Promise.race([s.transfer(offer, payload), gate(opts.signal)]),
      };
    },
    async startReceive(opts) {
      const s = await Promise.race([inner.startReceive(opts), gate(opts.signal)]);
      return {
        offer: s.offer,
        accept: (sink) => Promise.race([s.accept(sink), gate(opts.signal)]),
        reject: () => s.reject(),
      };
    },
  };
}

export type EventOf<T extends BridgeEvent["t"]> = Extract<BridgeEvent, { t: T }>;

export interface BridgeHandle {
  events: BridgeEvent[];
  /** Everything the bridge wrote to stderr. */
  stderr: string[];
  exit: Promise<number>;
  /** Writes a command line (objects are JSON-encoded, strings sent raw). */
  send(cmd: BridgeCommand | string): void;
  /** Resolves with the first (already seen or future) event of type `t` matching `pred`. */
  waitFor<T extends BridgeEvent["t"]>(t: T, pred?: (e: EventOf<T>) => boolean): Promise<EventOf<T>>;
  /** Closes stdin (= cancel). */
  eof(): void;
}

/** Event log + waiters shared by the in-process and spawned variants. */
function createHandle(
  writeLine: (line: string) => void,
  eof: () => void,
  exit: Promise<number>,
  stderr: string[],
) {
  const events: BridgeEvent[] = [];
  const watchers: Array<() => void> = [];
  let partial = "";
  const decoder = new TextDecoder();
  const handle: BridgeHandle = {
    events,
    stderr,
    exit,
    eof,
    send: (cmd) => writeLine(typeof cmd === "string" ? cmd : JSON.stringify(cmd)),
    async waitFor(t, pred = () => true) {
      const deadline = Date.now() + WAIT_MS;
      for (;;) {
        const hit = events.find((e) => e.t === t && pred(e as never));
        if (hit) return hit as never;
        const left = deadline - Date.now();
        if (left <= 0)
          throw new Error(
            `timed out waiting for ${t}; saw ${JSON.stringify(events.map((e) => e.t))}`,
          );
        await Promise.race([new Promise<void>((r) => watchers.push(r)), Bun.sleep(left)]);
      }
    },
  };
  const feed = (chunk: string | Uint8Array) => {
    partial += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    const lines = partial.split("\n");
    partial = lines.pop() ?? "";
    for (const l of lines) events.push(JSON.parse(l) as BridgeEvent);
    for (const w of watchers.splice(0)) w();
  };
  return { handle, feed };
}

/** `transport` undefined = the real transport (needs a relay URL in `server`). */
export function startBridge(opts: { server?: URL; transport?: Transport }): BridgeHandle {
  const input = new TransformStream<Uint8Array, Uint8Array>();
  const writer = input.writable.getWriter();
  const encoder = new TextEncoder();
  const stderr: string[] = [];
  let feed!: (chunk: string | Uint8Array) => void;
  const { rt } = createTestRuntime(opts.transport as Transport, {
    stdin: { isTTY: false, stream: () => input.readable },
    out: { isTTY: false, write: async (chunk) => feed(chunk) },
    err: { isTTY: false, write: (t) => void stderr.push(t) },
    ...(opts.transport
      ? {}
      : { loadTransport: () => import("../../src/transport/transport.env.ts") }),
  });
  const argv = opts.server ? ["-s", opts.server.href, "bridge"] : ["bridge"];
  const made = createHandle(
    (line) => void writer.write(encoder.encode(`${line}\n`)),
    () => void writer.close(),
    run(argv, rt),
    stderr,
  );
  feed = made.feed;
  return made.handle;
}

/** The real thing: `bun main.ts bridge` (or a compiled binary) as a child process. */
export function spawnBridge(cmd: string[], server: URL, env: Record<string, string> = {}) {
  const proc = Bun.spawn([...cmd, "-s", server.href, "bridge"], {
    env: { ...process.env, ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr: string[] = [];
  const { handle, feed } = createHandle(
    (line) => {
      proc.stdin.write(`${line}\n`);
      proc.stdin.flush();
    },
    () => void proc.stdin.end(),
    proc.exited,
    stderr,
  );
  void (async () => {
    for await (const c of proc.stdout) feed(c);
  })();
  void (async () => {
    for await (const c of proc.stderr) stderr.push(new TextDecoder().decode(c));
  })();
  return handle;
}

/** Sorted "D path" / "F path sha" lines: a comparable fingerprint of a tree or a single file. */
export async function fingerprint(root: string, rel = ""): Promise<string[]> {
  const lines: string[] = [];
  for (const e of (await readdir(join(root, rel), { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const p = join(rel, e.name);
    if (e.isDirectory()) lines.push(`D ${p}`, ...(await fingerprint(root, p)));
    else lines.push(`F ${p} ${await sha256File(join(root, p))}`);
  }
  return lines;
}

export async function sha256File(path: string): Promise<string> {
  const h = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) h.update(chunk);
  return h.digest("hex");
}

export const readText = (path: string) => readFile(path, "utf8");

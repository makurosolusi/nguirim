/** `nguirim bridge`: JSON-lines control channel for the desktop app. See docs/bridge-protocol.md. */

import { BRIDGE_PROTOCOL_VERSION, type BridgeEvent } from "@nguirim/core";
import pkg from "../../package.json" with { type: "json" };
import type { CommandCtx } from "../io/runtime.types.ts";
import {
  createDecision,
  createEmitter,
  errorEvent,
  type Job,
  MAX_LINE_BYTES,
  ProtocolViolation,
  parseCommand,
  readLines,
} from "./bridge.protocol.ts";
import { runBridgeProbe } from "./bridge-probe.service.ts";
import { runBridgeReceive } from "./bridge-receive.service.ts";
import { planPaths, runBridgeSend } from "./bridge-send.service.ts";

const EXIT_OK = 0;
const EXIT_ERROR = 1;
const EXIT_PROTOCOL = 2;

/** Runs the bridge until its one transfer (or one-shot command) ends; returns the exit code. */
export async function runBridge(ctx: CommandCtx): Promise<number> {
  const abort = new AbortController();
  ctx.signal?.addEventListener("abort", () => abort.abort(), { once: true });
  // A write failure means the host is gone: stop the transfer instead of running headless.
  const emitter = createEmitter(
    (line) => ctx.out.write(line),
    () => abort.abort(),
  );
  const decision = createDecision();
  let via: "lan" | "ws" | "http" | undefined;
  const job: Job = {
    server: ctx.server,
    transport: ctx.transport,
    emitter,
    signal: abort.signal,
    decision,
    via: () => via,
    log: (message) => ctx.err.write(`nguirim: ${message}\n`),
    onEvent(e) {
      if (e.type === "transport") via = e.via;
      emitter.transfer(e);
    },
  };

  let resolveExit!: (code: number) => void;
  const exit = new Promise<number>((r) => {
    resolveExit = r;
  });
  let running: Promise<void> | undefined;
  let violation = false;

  /** Runs one job; its outcome decides the exit code. */
  const start = (work: () => Promise<BridgeEvent>) => {
    running = (async () => {
      try {
        emitter.emit(await work());
        if (!violation) resolveExit(EXIT_OK);
      } catch (err) {
        if (abort.signal.aborted) {
          emitter.emit({ t: "done", cancelled: true });
          if (!violation) resolveExit(EXIT_OK);
        } else {
          emitter.emit(errorEvent(err, true));
          if (!violation) resolveExit(EXIT_ERROR);
        }
      }
    })();
  };
  const reject = (message: string) =>
    emitter.emit({ t: "error", code: "BAD_COMMAND", message, fatal: false });

  const pump = async () => {
    try {
      for await (const line of readLines(ctx.stdin.stream(), MAX_LINE_BYTES)) {
        const parsed = parseCommand(line);
        if (!parsed.ok) {
          reject(parsed.message);
          continue;
        }
        const cmd = parsed.cmd;
        if (cmd.t === "cancel") {
          abort.abort();
          if (!running) resolveExit(EXIT_OK);
        } else if (cmd.t === "accept" || cmd.t === "decline") {
          if (decision.isOpen()) decision.answer(cmd.t === "accept");
          else reject(`${cmd.t} before an offer`);
        } else if (running) {
          throw new ProtocolViolation("one transfer per process");
        } else if (cmd.t === "send") start(() => runBridgeSend(cmd, job));
        else if (cmd.t === "receive") start(() => runBridgeReceive(cmd, job));
        else if (cmd.t === "plan") start(() => planPaths(cmd.paths));
        else start(() => runBridgeProbe());
      }
      abort.abort(); // stdin EOF = cancel
      if (!running) resolveExit(EXIT_OK);
    } catch (err) {
      if (!(err instanceof ProtocolViolation)) {
        abort.abort();
        emitter.emit(errorEvent(err, true));
        resolveExit(EXIT_ERROR);
        return;
      }
      violation = true;
      abort.abort();
      emitter.emit({ t: "error", code: "BAD_COMMAND", message: err.message, fatal: true });
      await running; // let a cancelled receive clean its temp folder before exiting
      resolveExit(EXIT_PROTOCOL);
    }
  };

  emitter.emit({ t: "ready", v: BRIDGE_PROTOCOL_VERSION, version: pkg.version });
  void pump();
  const code = await exit;
  await emitter.flush();
  return code;
}

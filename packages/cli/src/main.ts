#!/usr/bin/env bun
import pkg from "../package.json" with { type: "json" };
import { parseCli } from "./cli.args.ts";
import { resolveServer } from "./cli.config.ts";
import { runConfig } from "./config.command.ts";
import { describeError, EXIT_INTERRUPTED } from "./io/exit.service.ts";
import { HELP } from "./io/help.view.ts";
import { createRuntime } from "./io/runtime.service.ts";
import type { Runtime } from "./io/runtime.types.ts";
import type { Transport } from "./io/transport.port.ts";
import { runReceive } from "./receive.command.ts";
import { runSend } from "./send.command.ts";
import { cleanupOldExecutable } from "./update/exe-replace.service.ts";
import { runUpdate } from "./update/update.command.ts";

/** Grace period after the first Ctrl-C before the process force-quits. */
const FORCE_EXIT_MS = 2000;

/**
 * Binds the real transport (transport/session.service.ts, track T3).
 * MERGE: replace the body with `return import("./transport/session.service.ts");` — a literal
 * specifier is needed for `bun build --compile` to bundle it. It is a variable now only so
 * typecheck passes while that file does not exist yet.
 */
function loadTransport(): Promise<Transport> {
  return import("./transport/session.service.ts");
}

/** Runs the CLI against a runtime and returns the process exit code. */
export async function run(argv: string[], rt: Runtime): Promise<number> {
  try {
    const args = parseCli(argv);
    if (args.command === "help") {
      await rt.out.write(HELP);
      return 0;
    }
    if (args.command === "version") {
      await rt.out.write(`${pkg.version}\n`);
      return 0;
    }
    if (args.command === "update") {
      await runUpdate({
        env: rt.env,
        platform: rt.platform,
        arch: process.arch,
        execPath: process.execPath,
        currentVersion: pkg.version,
        say: (text) => rt.out.write(text),
        signal: rt.signal,
      });
      return 0;
    }
    if (args.command === "config") {
      await runConfig(args, rt);
      return 0;
    }
    const server = await resolveServer({
      flag: args.server,
      env: rt.env,
      platform: rt.platform,
      readFile: rt.readFile,
    });
    const ctx = { ...rt, server, transport: await rt.loadTransport() };
    if (args.command === "send") await runSend(args.positionals, args.flags, ctx);
    else await runReceive(args.positionals, args.flags, ctx);
    return 0;
  } catch (err) {
    if (rt.signal?.aborted) {
      rt.err.write("\n");
      return EXIT_INTERRUPTED;
    }
    const { exit, message } = describeError(err);
    rt.err.write(`nguirim: ${message}\n`);
    if (rt.env.NGUIRIM_DEBUG === "1" && err instanceof Error) rt.err.write(`${err.stack}\n`);
    return exit;
  }
}

/** Process entry: wires signals and the real runtime. A function (not top-level await) so `--bytecode` builds. */
async function main(): Promise<void> {
  const abort = new AbortController();
  // First Ctrl-C aborts cleanly; a second one, or 2 s without a clean exit, force-quits.
  process.on("SIGINT", () => {
    if (abort.signal.aborted) process.exit(EXIT_INTERRUPTED);
    abort.abort();
    setTimeout(() => process.exit(EXIT_INTERRUPTED), FORCE_EXIT_MS).unref();
  });
  if (process.platform === "win32") void cleanupOldExecutable(process.execPath);
  const code = await run(process.argv.slice(2), createRuntime(loadTransport, abort.signal));
  process.exit(code);
}

if (import.meta.main) void main();

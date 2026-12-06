import { readFile } from "node:fs/promises";
import type { Transport } from "../transport/transport.env.ts";
import { createClipboard } from "./clipboard.service.ts";
import type { Runtime } from "./runtime.types.ts";
import { askYesNo, readTtyLine } from "./tty.service.ts";

function writeStdout(chunk: string | Uint8Array): Promise<void> {
  return new Promise((done, fail) => {
    process.stdout.write(chunk, (err) => (err ? fail(err) : done()));
  });
}

/** The real process-backed runtime. */
export function createRuntime(
  loadTransport: () => Promise<Transport>,
  signal: AbortSignal,
): Runtime {
  const err = (text: string) => void process.stderr.write(text);
  return {
    env: process.env,
    platform: process.platform,
    cwd: process.cwd(),
    out: { isTTY: process.stdout.isTTY === true, write: writeStdout },
    err: { isTTY: process.stderr.isTTY === true, write: err },
    stdin: { isTTY: process.stdin.isTTY === true, stream: () => Bun.stdin.stream() },
    clipboard: createClipboard(),
    ask: (question) => askYesNo(question, err, () => readTtyLine(process.platform, signal)),
    readFile: async (path) => {
      try {
        return await readFile(path, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    loadTransport,
    signal,
  };
}

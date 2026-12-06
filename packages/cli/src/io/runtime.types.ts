import type { Transport } from "../transport/transport.env.ts";
import type { Clipboard } from "./clipboard.service.ts";

/** Everything the commands touch outside the process; injected so tests need no real terminal. */
export interface Runtime {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  cwd: string;
  /** stdout; `write` resolves once the chunk is flushed (pipe backpressure). */
  out: { isTTY: boolean; write(chunk: string | Uint8Array): Promise<void> };
  err: { isTTY: boolean; write(text: string): void };
  stdin: { isTTY: boolean; stream(): ReadableStream<Uint8Array> };
  clipboard: Clipboard;
  /** Asks a yes/no question on the terminal (used by --ask). */
  ask(question: string): Promise<boolean>;
  /** File contents, or null when the file does not exist. */
  readFile(path: string): Promise<string | null>;
  loadTransport(): Promise<Transport>;
  signal?: AbortSignal;
}

/** Per-run flags shared by the commands. */
export interface CommandFlags {
  quiet: boolean;
  force: boolean;
  ask: boolean;
  clipboard: boolean;
  text: boolean;
  output?: string;
}

/** A runtime with its transport and server resolved. */
export interface CommandCtx extends Runtime {
  transport: Transport;
  server: URL;
}

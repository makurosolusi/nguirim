/** JSON-lines plumbing of the desktop bridge: line reader, command parser, ordered emitter, job context. */

import { isAbsolute } from "node:path";
import type { BridgeCommand, BridgeErrorCode, BridgeEvent } from "@nguirim/core";
import { ERROR_INFO } from "@nguirim/shared";
import { describeError } from "../io/exit.service.ts";
import type { TransferEvent, Transport } from "../transport/transport.env.ts";

/** stdin lines longer than this are a protocol violation; fits a 1 MiB text even when JSON-escaped (6x). */
export const MAX_LINE_BYTES = 8 * 1024 * 1024;
/** Largest text sent or returned inline. */
export const MAX_TEXT_BYTES = 1024 * 1024;
/** Minimum spacing of non-final `progress` events. */
export const PROGRESS_INTERVAL_MS = 100;

/** The host broke the protocol (oversized line, second transfer): fatal, exit code 2. */
export class ProtocolViolation extends Error {
  override name = "ProtocolViolation";
}

/** Yields complete lines of a byte stream; throws `ProtocolViolation` when one exceeds `maxBytes`. */
export async function* readLines(
  stream: ReadableStream<Uint8Array>,
  maxBytes = MAX_LINE_BYTES,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of stream) {
    buf += decoder.decode(chunk, { stream: true });
    let nl = buf.indexOf("\n");
    while (nl >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (Buffer.byteLength(line) > maxBytes) throw new ProtocolViolation("input line too long");
      if (line.trim()) yield line;
      nl = buf.indexOf("\n");
    }
    if (Buffer.byteLength(buf) > maxBytes) throw new ProtocolViolation("input line too long");
  }
  buf += decoder.decode();
  if (buf.trim()) yield buf;
}

export type Parsed = { ok: true; cmd: BridgeCommand } | { ok: false; message: string };

const bad = (message: string): Parsed => ({ ok: false, message });
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every((p) => typeof p === "string" && p !== "");
const isAbs = isAbsolute;

/** Validates one stdin line into a command; failures become non-fatal `BAD_COMMAND` messages. */
export function parseCommand(line: string): Parsed {
  let o: Record<string, unknown>;
  try {
    const v: unknown = JSON.parse(line);
    if (typeof v !== "object" || v === null || Array.isArray(v))
      return bad("command is not an object");
    o = v as Record<string, unknown>;
  } catch {
    return bad("command is not valid JSON");
  }
  const offline = o.offline === true;
  switch (o.t) {
    case "send":
      if (typeof o.text === "string") {
        const n = Buffer.byteLength(o.text);
        if (n === 0 || n > MAX_TEXT_BYTES) return bad("text must be 1 byte to 1 MiB");
        return { ok: true, cmd: { t: "send", text: o.text, offline } };
      }
      if (!isStrings(o.paths) || !o.paths.every(isAbs))
        return bad("send needs absolute paths or text");
      return { ok: true, cmd: { t: "send", paths: o.paths, offline } };
    case "receive":
      if (typeof o.code !== "string" || typeof o.dest !== "string" || !isAbs(o.dest))
        return bad("receive needs code and an absolute dest");
      return { ok: true, cmd: { t: "receive", code: o.code, dest: o.dest, offline } };
    case "plan":
      if (!isStrings(o.paths) || !o.paths.every(isAbs)) return bad("plan needs absolute paths");
      return { ok: true, cmd: { t: "plan", paths: o.paths } };
    case "accept":
    case "decline":
    case "cancel":
    case "probe":
      return { ok: true, cmd: { t: o.t } };
    default:
      return bad(`unknown command ${JSON.stringify(String(o.t)).slice(0, 40)}`);
  }
}

/** Maps any thrown value to an `error` event (code from `TransferError`/`CliError`, else INTERNAL). */
export function errorEvent(err: unknown, fatal: boolean): BridgeEvent {
  const c = (err as { code?: unknown } | null)?.code;
  const code: BridgeErrorCode =
    typeof c === "string" && (c === "NETWORK" || Object.hasOwn(ERROR_INFO, c))
      ? (c as BridgeErrorCode)
      : err instanceof Error && err.name === "CodeError"
        ? "BAD_REQUEST"
        : "INTERNAL";
  return { t: "error", code, message: describeError(err).message, fatal };
}

export interface Emitter {
  emit(event: BridgeEvent): void;
  /** Forwards a transfer event; `progress` is throttled to one per interval, the final one always passes. */
  transfer(e: TransferEvent): void;
  /** Resolves once everything emitted so far is written. */
  flush(): Promise<void>;
}

/** Ordered JSON-line writer; a failed write (host gone) calls `onWriteError` once per failure. */
export function createEmitter(
  write: (line: string) => Promise<void>,
  onWriteError: (cause: unknown) => void,
  now: () => number = Date.now,
): Emitter {
  let chain: Promise<void> = Promise.resolve();
  let lastProgress = Number.NEGATIVE_INFINITY;
  const emit = (event: BridgeEvent) => {
    const line = `${JSON.stringify(event)}\n`;
    chain = chain.then(() => write(line)).catch(onWriteError);
  };
  return {
    emit,
    transfer(e) {
      if (e.type === "progress") {
        const t = now();
        if (e.bytes < e.total && t - lastProgress < PROGRESS_INTERVAL_MS) return;
        lastProgress = t;
      }
      emit({ t: "event", e });
    },
    flush: () => chain,
  };
}

/** The receiver's accept/decline answer; only valid once an offer was shown. */
export interface Decision {
  /** Marks that an offer is pending, so accept/decline become valid. */
  open(): void;
  isOpen(): boolean;
  /** Resolves true (accept) or false (decline); the first answer wins. */
  answer(accept: boolean): void;
  result: Promise<boolean>;
}

export function createDecision(): Decision {
  let open = false;
  let resolve!: (accept: boolean) => void;
  const result = new Promise<boolean>((r) => {
    resolve = r;
  });
  return {
    open: () => {
      open = true;
    },
    isOpen: () => open,
    answer: resolve,
    result,
  };
}

/** What a transfer service needs from the bridge. */
export interface Job {
  server: URL;
  transport: Transport;
  emitter: Emitter;
  signal: AbortSignal;
  decision: Decision;
  /** Transport the data went over, once reported. */
  via(): "lan" | "ws" | "http" | undefined;
  /** Path-free stderr log line. */
  log(message: string): void;
  /** Event callback for the transport: records `via` and forwards to the emitter. */
  onEvent(e: TransferEvent): void;
}

/** Rejects when `signal` aborts; race it against waits that must end on cancel. */
export function whenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

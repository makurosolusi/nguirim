/**
 * Mailbox over one TCP socket (offline rendezvous, docs/protocol.md §11): newline-delimited JSON of
 * the same plain `MailboxMessage`s the relay carries. Every line is validated; junk fails the
 * mailbox with WRONG_CODE before the peer's `confirm` (a failed handshake) and INTEGRITY after.
 */

import type { Socket } from "node:net";
import { concat, type Mailbox, networkError, type Role, transferError, u8 } from "@nguirim/core";
import { ErrorCode, MAX_MAILBOX_MESSAGE, type MailboxMessage } from "@nguirim/shared";

const NEWLINE = 0x0a;
const decoder = new TextDecoder();
/** Same as the relay's per-side queue limit. */
const MAX_QUEUED = 64;
const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const isB64 = (v: unknown): v is string => typeof v === "string" && B64.test(v);

/** One validated mailbox message from a line, or null when the line is not one. */
export function parseMailboxLine(line: string): MailboxMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null; // not JSON: the caller fails the mailbox
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  switch (o.t) {
    case "pake":
      if (!isB64(o.y) || (o.sid !== undefined && !isB64(o.sid))) return null;
      return o.sid === undefined ? { t: "pake", y: o.y } : { t: "pake", sid: o.sid, y: o.y };
    case "confirm":
      return isB64(o.mac) ? { t: "confirm", mac: o.mac } : null;
    case "abort":
      return typeof o.code === "string" ? { t: "abort", code: o.code as ErrorCode } : null;
    case "sealed":
      return Number.isSafeInteger(o.seq) && (o.seq as number) >= 0 && isB64(o.ct)
        ? { t: "sealed", seq: o.seq as number, ct: o.ct }
        : null;
    default:
      return null;
  }
}

/** One side of an offline session: plain messages over a connected socket. */
export class SocketMailbox implements Mailbox {
  private queue: MailboxMessage[] = [];
  private waiters: (() => void)[] = [];
  private failure: Error | null = null;
  private pending: Uint8Array = new Uint8Array(0);
  private confirmed = false;
  private reported = false;
  /** True once our own `confirm` went out: from then on the peer could test one guess of the code. */
  confirmSent = false;
  private stop = new AbortController();
  readonly signal: AbortSignal;

  constructor(
    private socket: Socket,
    readonly role: Role,
    readonly nameplate: string,
    userSignal?: AbortSignal,
    /** Called once, synchronously, when this handshake fails as a wrong code (abort sent, or junk). */
    private onWrongCode?: () => void,
  ) {
    this.signal = userSignal ? AbortSignal.any([userSignal, this.stop.signal]) : this.stop.signal;
    this.signal.addEventListener("abort", () =>
      this.fail(networkError("offline mailbox (closed)")),
    );
    socket.on("data", (d: Buffer) => this.onData(d));
    socket.on("error", (e) => this.fail(networkError("offline mailbox", e)));
    socket.on("close", () => this.fail(networkError("offline mailbox (peer closed)")));
  }

  /** Post one message as a JSON line; `detached` still posts after the user aborted. */
  post(msg: MailboxMessage, detached = false): Promise<void> {
    if (msg.t === "abort" && msg.code === ErrorCode.WRONG_CODE) this.reportWrongCode();
    if (msg.t === "confirm") this.confirmSent = true;
    if (!detached && this.signal.aborted)
      return Promise.reject(networkError(`offline post ${msg.t} (aborted)`));
    if (this.socket.destroyed || this.socket.writableEnded)
      return Promise.reject(networkError(`offline post ${msg.t} (socket closed)`));
    return new Promise((resolve, reject) => {
      this.socket.write(`${JSON.stringify(msg)}\n`, (err) =>
        err ? reject(networkError(`offline post ${msg.t}`, err)) : resolve(),
      );
    });
  }

  /** Next peer message; throws once the mailbox failed or closed and nothing is queued. */
  async next(): Promise<MailboxMessage> {
    for (;;) {
      const m = this.queue.shift();
      if (m) return m;
      if (this.failure) throw this.failure;
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }

  /** Stop receiving and end the socket after queued writes flush. */
  close(): void {
    this.stop.abort();
    this.socket.end();
  }

  /** Offline sessions keep no state elsewhere: removing is closing. */
  async remove(): Promise<boolean> {
    this.close();
    return true;
  }

  private onData(d: Buffer): void {
    if (this.failure) return;
    this.pending = this.pending.length ? concat(this.pending, u8(d)) : u8(d);
    const problem = this.drain();
    if (problem) this.bad(problem);
    else this.notify();
  }

  /** Queues every complete line; returns what was wrong with the first bad one. */
  private drain(): string | null {
    let nl = this.pending.indexOf(NEWLINE);
    while (nl >= 0) {
      const line = this.pending.subarray(0, nl);
      this.pending = this.pending.subarray(nl + 1);
      if (line.length > MAX_MAILBOX_MESSAGE) return "line over the message cap";
      const msg = parseMailboxLine(decoder.decode(line));
      if (!msg) return "malformed line";
      if (this.queue.length >= MAX_QUEUED) return "too many queued messages";
      if (msg.t === "confirm") this.confirmed = true;
      this.queue.push(msg);
      nl = this.pending.indexOf(NEWLINE);
    }
    return this.pending.length > MAX_MAILBOX_MESSAGE ? "line over the message cap" : null;
  }

  /** A peer that sends junk ends the mailbox; queued messages are still delivered first. */
  private bad(what: string): void {
    const code = this.confirmed ? ErrorCode.INTEGRITY : ErrorCode.WRONG_CODE;
    if (code === ErrorCode.WRONG_CODE) this.reportWrongCode();
    this.fail(transferError(code, this.role, new Error(`offline mailbox: ${what}`)));
    this.socket.destroy();
  }

  private reportWrongCode(): void {
    if (this.reported) return;
    this.reported = true;
    this.onWrongCode?.();
  }

  private fail(err: Error): void {
    this.failure ??= err;
    this.notify();
  }

  private notify(): void {
    for (const w of this.waiters.splice(0)) w();
  }
}

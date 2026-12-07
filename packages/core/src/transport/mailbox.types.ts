/** The ordered message channel PAKE and sealed control messages run over (relay room or other). */

import type { MailboxMessage, SenderReport } from "@nguirim/shared";
import type { Role } from "./transfer.error.ts";

/**
 * One side of a mailbox: plain messages in order, plus lifecycle hooks. `next()` must only deliver
 * well-formed `MailboxMessage`s (the handshake trusts their shape); an implementation over an
 * untrusted channel validates each message and fails instead of passing junk on.
 */
export interface Mailbox {
  readonly role: Role;
  /** Binds the CPace channel id; the first word of the code. */
  readonly nameplate: string;
  /** Aborts when the user aborts or the mailbox is closed. */
  readonly signal: AbortSignal;
  /** Post one plain message; `detached` ignores the abort signal (last words on cancel). */
  post(msg: MailboxMessage, detached?: boolean): Promise<void>;
  /** Next peer message; throws once the mailbox failed or closed and nothing is queued. */
  next(): Promise<MailboxMessage>;
  /** Stop receiving; pending and later `next()` calls fail. */
  close(): void;
  /** Tear the mailbox down for good (best effort); the sender may attach a stats report. */
  remove(report?: SenderReport): Promise<boolean>;
}

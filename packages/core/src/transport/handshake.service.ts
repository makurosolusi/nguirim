/** CPace handshake and key confirmation over the mailbox (PLAN §2.1-2.2), then sealed control messages. */

import { type ControlMessage, ErrorCode, type MailboxMessage } from "@nguirim/shared";
import { b64, randomBytes, unb64 } from "../crypto/bytes.util.ts";
import { AD_RECEIVER, AD_SENDER, channelId, cpaceStart } from "../crypto/cpace.service.ts";
import { IntegrityError } from "../crypto/integrity.error.ts";
import {
  confirmMac,
  type Direction,
  deriveSessionKeys,
  openControl,
  SeqTracker,
  type SessionKeys,
  sealControl,
  verifyConfirm,
} from "../crypto/session-keys.service.ts";
import type { Mailbox } from "./mailbox.types.ts";
import { TransferError, transferError } from "./transfer.error.ts";

const SID_BYTES = 16;
const POINT_BYTES = 32;
const utf8 = (s: string) => new TextEncoder().encode(s);

/** Keys of a confirmed session plus the sealed control channel. */
export interface Session {
  room: Mailbox;
  isk: Uint8Array;
  keys: SessionKeys;
  ctrl: ControlChannel;
}

/** Sealed control messages in both directions; plain `abort` is ignored once confirmed (amendment 4). */
export class ControlChannel {
  private out: SeqTracker;
  private in: SeqTracker;

  constructor(
    private room: Mailbox,
    private keys: SessionKeys,
  ) {
    const send: Direction = room.role === "send" ? "s2r" : "r2s";
    this.out = new SeqTracker(send);
    this.in = new SeqTracker(send === "s2r" ? "r2s" : "s2r");
  }

  /** Seal and post one control message; `detached` still posts after the user aborted. */
  async send(msg: ControlMessage, detached = false): Promise<void> {
    const seq = this.out.next();
    const ct = await sealControl(this.keys, this.out.dir, seq, msg);
    await this.room.post({ t: "sealed", seq, ct: b64(ct) }, detached);
  }

  /** Next authenticated control message from the peer. */
  async recv(): Promise<ControlMessage> {
    for (;;) {
      const m = await this.room.next();
      if (m.t === "abort") continue;
      if (m.t !== "sealed") {
        throw transferError(
          ErrorCode.INTEGRITY,
          this.room.role,
          new Error(`plain ${m.t} after confirm`),
        );
      }
      try {
        const msg = await openControl(this.keys, this.in.dir, m.seq, unb64(m.ct));
        this.in.accept(m.seq);
        return msg;
      } catch (err) {
        if (err instanceof IntegrityError)
          throw transferError(ErrorCode.INTEGRITY, this.room.role, err);
        throw err;
      }
    }
  }
}

/** Await the next mailbox message of type `t`; a plain abort before confirm ends the session. */
async function expect<T extends MailboxMessage["t"]>(room: Mailbox, t: T) {
  const m = await room.next();
  if (m.t === "abort") {
    const code = m.code === ErrorCode.WRONG_CODE ? ErrorCode.WRONG_CODE : ErrorCode.INTEGRITY;
    throw transferError(code, room.role, new Error(`peer aborted with ${String(m.code)}`));
  }
  if (m.t !== t) {
    throw transferError(ErrorCode.INTEGRITY, room.role, new Error(`expected ${t}, got ${m.t}`));
  }
  return m as Extract<MailboxMessage, { t: T }>;
}

/** Decode a 32-byte CPace point; anything else is a failed handshake (null). */
const point = (y: unknown): Uint8Array | null => {
  const b = unb64(y);
  return b.length === POINT_BYTES ? b : null;
};

/**
 * Failed handshake (wrong code or invalid point): post a plain abort (allowed before confirm),
 * delete the room so the code cannot be retried, throw WRONG_CODE for this side.
 */
async function wrongCode(room: Mailbox, cause: unknown): Promise<never> {
  // Best effort on both: we are already failing and the relay expires the room anyway.
  await room.post({ t: "abort", code: ErrorCode.WRONG_CODE }).catch(() => undefined);
  await room.remove();
  throw transferError(ErrorCode.WRONG_CODE, room.role, cause);
}

/**
 * Sender step 1: post the CPace message; the returned function finishes once the receiver answers.
 * A custom `SendOptions.rendezvous` must return this function's result as `finish` (never a session
 * it built itself), and owns closing/removing its mailbox when it throws before returning.
 */
export async function senderPake(room: Mailbox, secret: string) {
  const sid = randomBytes(SID_BYTES);
  const party = cpaceStart({
    prs: utf8(secret),
    ci: channelId(room.nameplate),
    sid,
    ad: AD_SENDER,
  });
  await room.post({ t: "pake", sid: b64(sid), y: b64(party.y) });
  return async function finish(): Promise<Session> {
    const ya = party.y;
    const yb = point((await expect(room, "pake")).y);
    if (!yb) return wrongCode(room, new Error("receiver point is not 32 bytes"));
    let isk: Uint8Array;
    try {
      isk = party.finish(yb, AD_RECEIVER, "initiator");
    } catch (err) {
      return wrongCode(room, err);
    }
    const keys = await deriveSessionKeys(isk, sid);
    const mac = unb64((await expect(room, "confirm")).mac);
    if (!verifyConfirm(keys.confirmR, ya, yb, mac))
      return wrongCode(room, new Error("bad confirm"));
    await room.post({ t: "confirm", mac: b64(confirmMac(keys.confirmS, ya, yb)) });
    return { room, isk, keys, ctrl: new ControlChannel(room, keys) };
  };
}

/**
 * Receiver: answer the sender's CPace message and verify its confirmation. A custom
 * `ReceiveOptions.rendezvous` must return this function's session, and owns closing its mailbox
 * when this (or anything else in the rendezvous) throws.
 */
export async function receiverPake(room: Mailbox, password: string): Promise<Session> {
  const first = await expect(room, "pake");
  const sid = unb64(first.sid);
  const ya = point(first.y);
  if (!ya || sid.length !== SID_BYTES) return wrongCode(room, new Error("malformed sender pake"));
  const party = cpaceStart({
    prs: utf8(password),
    ci: channelId(room.nameplate),
    sid,
    ad: AD_RECEIVER,
  });
  const yb = party.y;
  let isk: Uint8Array;
  try {
    isk = party.finish(ya, AD_SENDER, "responder");
  } catch (err) {
    return wrongCode(room, err);
  }
  const keys = await deriveSessionKeys(isk, sid);
  await room.post({ t: "pake", y: b64(yb) });
  await room.post({ t: "confirm", mac: b64(confirmMac(keys.confirmR, ya, yb)) });
  let mac: Uint8Array;
  try {
    mac = unb64((await expect(room, "confirm")).mac);
  } catch (err) {
    // The sender deletes the room right after a wrong-code abort; a vanished room here means the same.
    const gone = err instanceof TransferError && /^ROOM_(NOT_FOUND|EXPIRED)$/.test(err.code);
    if (gone) throw transferError(ErrorCode.WRONG_CODE, "receive", err);
    throw err;
  }
  if (!verifyConfirm(keys.confirmS, ya, yb, mac)) return wrongCode(room, new Error("bad confirm"));
  return { room, isk, keys, ctrl: new ControlChannel(room, keys) };
}

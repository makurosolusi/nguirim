/** CPace handshake and key confirmation over the mailbox (PLAN §2.1-2.2), then sealed control messages. */

import { randomBytes } from "node:crypto";
import { type ControlMessage, ErrorCode, type MailboxMessage } from "@nguirim/shared";
import { u8 } from "../crypto/bytes.util.ts";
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
import type { RoomClient } from "./mailbox.client.ts";
import { TransferError, transferError } from "./transfer.error.ts";

const SID_BYTES = 16;
const POINT_BYTES = 32;
const utf8 = (s: string) => new TextEncoder().encode(s);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const unb64 = (s: unknown): Uint8Array => u8(Buffer.from(typeof s === "string" ? s : "", "base64"));

/** Keys of a confirmed session plus the sealed control channel. */
export interface Session {
  room: RoomClient;
  isk: Uint8Array;
  keys: SessionKeys;
  ctrl: ControlChannel;
}

/** Sealed control messages in both directions; plain `abort` is ignored once confirmed (amendment 4). */
export class ControlChannel {
  private out: SeqTracker;
  private in: SeqTracker;

  constructor(
    private room: RoomClient,
    private keys: SessionKeys,
  ) {
    const send: Direction = room.role === "send" ? "s2r" : "r2s";
    this.out = new SeqTracker(send);
    this.in = new SeqTracker(send === "s2r" ? "r2s" : "s2r");
  }

  /** Seal and post one control message. */
  async send(msg: ControlMessage): Promise<void> {
    const seq = this.out.next();
    const ct = await sealControl(this.keys, this.out.dir, seq, msg);
    await this.room.post({ t: "sealed", seq, ct: b64(ct) });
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
async function expect<T extends MailboxMessage["t"]>(room: RoomClient, t: T) {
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

const point = (y: unknown, role: "send" | "receive"): Uint8Array => {
  const b = unb64(y);
  if (b.length !== POINT_BYTES)
    throw transferError(ErrorCode.WRONG_CODE, role, new Error("bad point"));
  return b;
};

/** Wrong code on the sender: tell the receiver, delete the room, throw WRONG_CODE. */
async function senderWrongCode(room: RoomClient, cause: unknown): Promise<never> {
  await room.post({ t: "abort", code: ErrorCode.WRONG_CODE }).catch(() => undefined); // room is deleted next
  await room.remove();
  throw transferError(ErrorCode.WRONG_CODE, "send", cause);
}

/** Sender step 1: post the CPace message; the returned function finishes once the receiver answers. */
export async function senderPake(room: RoomClient, secret: string) {
  const sid = u8(randomBytes(SID_BYTES));
  const party = cpaceStart({
    prs: utf8(secret),
    ci: channelId(room.nameplate),
    sid,
    ad: AD_SENDER,
  });
  await room.post({ t: "pake", sid: b64(sid), y: b64(party.y) });
  return async function finish(): Promise<Session> {
    const ya = party.y;
    const yb = point((await expect(room, "pake")).y, "send");
    let isk: Uint8Array;
    try {
      isk = party.finish(yb, AD_RECEIVER, "initiator");
    } catch (err) {
      return senderWrongCode(room, err);
    }
    const keys = await deriveSessionKeys(isk, sid);
    const mac = unb64((await expect(room, "confirm")).mac);
    if (!verifyConfirm(keys.confirmR, ya, yb, mac))
      return senderWrongCode(room, new Error("bad confirm"));
    await room.post({ t: "confirm", mac: b64(confirmMac(keys.confirmS, ya, yb)) });
    return { room, isk, keys, ctrl: new ControlChannel(room, keys) };
  };
}

/** Receiver: answer the sender's CPace message and verify its confirmation. */
export async function receiverPake(room: RoomClient, password: string): Promise<Session> {
  const first = await expect(room, "pake");
  const sid = unb64(first.sid);
  const ya = point(first.y, "receive");
  if (sid.length !== SID_BYTES) {
    throw transferError(ErrorCode.INTEGRITY, "receive", new Error("bad sid length"));
  }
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
    throw transferError(ErrorCode.WRONG_CODE, "receive", err);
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
  if (!verifyConfirm(keys.confirmS, ya, yb, mac)) {
    await room.post({ t: "abort", code: ErrorCode.WRONG_CODE }).catch(() => undefined); // already failing
    throw transferError(ErrorCode.WRONG_CODE, "receive", new Error("bad confirm"));
  }
  return { room, isk, keys, ctrl: new ControlChannel(room, keys) };
}

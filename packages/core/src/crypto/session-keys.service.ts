/** Session keys from the CPace ISK (PLAN §2.1): key confirmation, sealed control messages, LAN auth. */

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  timingSafeEqual,
} from "node:crypto";
import { type ControlMessage, PROTOCOL_NAME } from "@nguirim/shared";
import { concat, u8 } from "./bytes.util.ts";
import { IntegrityError } from "./integrity.error.ts";

const KEY_BYTES = 32;
const TAG_BYTES = 16;
const MBOX_AAD = new TextEncoder().encode("nguirim/v1/mbox");
const LAN_LABEL_R = new TextEncoder().encode("r");
const LAN_LABEL_S = new TextEncoder().encode("s");

/** Direction of a sealed control message. */
export type Direction = "s2r" | "r2s";

/** Raw 32-byte keys derived from one session. */
export interface SessionKeys {
  confirmS: Uint8Array;
  confirmR: Uint8Array;
  mboxS2r: Uint8Array;
  mboxR2s: Uint8Array;
  lan: Uint8Array;
}

const hkdf = (isk: Uint8Array, salt: Uint8Array, label: string): Uint8Array =>
  new Uint8Array(hkdfSync("sha256", isk, salt, `nguirim/v1/${label}`, KEY_BYTES));

/** HKDF-SHA256(ikm = ISK, salt = sid) for every session key. */
export async function deriveSessionKeys(isk: Uint8Array, sid: Uint8Array): Promise<SessionKeys> {
  return {
    confirmS: hkdf(isk, sid, "confirm/s"),
    confirmR: hkdf(isk, sid, "confirm/r"),
    mboxS2r: hkdf(isk, sid, "mbox/s2r"),
    mboxR2s: hkdf(isk, sid, "mbox/r2s"),
    lan: hkdf(isk, sid, "lan"),
  };
}

const hmac = (key: Uint8Array, ...parts: Uint8Array[]): Uint8Array => {
  const h = createHmac("sha256", key);
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
};

/** Constant-time equality of two MACs (false on length mismatch). */
export const macEqual = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && timingSafeEqual(a, b);

/** Key-confirmation MAC: HMAC-SHA256(key, Ya || Yb). */
export const confirmMac = (key: Uint8Array, Ya: Uint8Array, Yb: Uint8Array): Uint8Array =>
  hmac(key, Ya, Yb);

/** Constant-time check of a peer's key-confirmation MAC. */
export const verifyConfirm = (key: Uint8Array, Ya: Uint8Array, Yb: Uint8Array, mac: Uint8Array) =>
  macEqual(confirmMac(key, Ya, Yb), mac);

/** LAN handshake tag sent by the receiver: HMAC(kLan, "r" || Ns || Nr). */
export const lanTagR = (kLan: Uint8Array, Ns: Uint8Array, Nr: Uint8Array): Uint8Array =>
  hmac(kLan, LAN_LABEL_R, Ns, Nr);

/** LAN handshake tag sent by the sender: HMAC(kLan, "s" || Nr || Ns). */
export const lanTagS = (kLan: Uint8Array, Nr: Uint8Array, Ns: Uint8Array): Uint8Array =>
  hmac(kLan, LAN_LABEL_S, Nr, Ns);

/** Constant-time check of the receiver's LAN tag. */
export const verifyLanTagR = (kLan: Uint8Array, Ns: Uint8Array, Nr: Uint8Array, tag: Uint8Array) =>
  macEqual(lanTagR(kLan, Ns, Nr), tag);

/** Constant-time check of the sender's LAN tag. */
export const verifyLanTagS = (kLan: Uint8Array, Nr: Uint8Array, Ns: Uint8Array, tag: Uint8Array) =>
  macEqual(lanTagS(kLan, Nr, Ns), tag);

/** 12-byte AES-GCM nonce: 0u32 || counter u64 BE (shared with the data stream). */
export function counterNonce(counter: number): Uint8Array {
  if (!Number.isSafeInteger(counter) || counter < 0) {
    throw new RangeError(`nonce counter must be a non-negative safe integer, got ${counter}`);
  }
  const n = new Uint8Array(12);
  new DataView(n.buffer).setBigUint64(4, BigInt(counter));
  return n;
}

const mboxKey = (k: SessionKeys, dir: Direction) => (dir === "s2r" ? k.mboxS2r : k.mboxR2s);

/**
 * AES-256-GCM seal of a JSON control message; returns ciphertext || tag.
 * `seq` MUST come from this direction's `SeqTracker.next()`: reusing a seq reuses the GCM nonce.
 */
export async function sealControl(
  k: SessionKeys,
  dir: Direction,
  seq: number,
  msg: ControlMessage,
): Promise<Uint8Array> {
  const c = createCipheriv("aes-256-gcm", mboxKey(k, dir), counterNonce(seq));
  c.setAAD(MBOX_AAD);
  return concat(u8(c.update(JSON.stringify(msg), "utf8")), u8(c.final()), u8(c.getAuthTag()));
}

/** Open a sealed control message; throws IntegrityError on a bad tag or malformed content. */
export async function openControl(
  k: SessionKeys,
  dir: Direction,
  seq: number,
  ct: Uint8Array,
): Promise<ControlMessage> {
  if (!Number.isSafeInteger(seq) || seq < 0) {
    throw new IntegrityError(`control ${dir}: invalid seq ${String(seq)}`);
  }
  if (!(ct instanceof Uint8Array) || ct.length < TAG_BYTES) {
    throw new IntegrityError(`control ${dir} seq ${seq}: ciphertext missing or shorter than tag`);
  }
  const d = createDecipheriv("aes-256-gcm", mboxKey(k, dir), counterNonce(seq));
  d.setAAD(MBOX_AAD);
  d.setAuthTag(ct.subarray(ct.length - TAG_BYTES));
  let plain: string;
  try {
    plain = d.update(ct.subarray(0, ct.length - TAG_BYTES), undefined, "utf8") + d.final("utf8");
  } catch (cause) {
    throw new IntegrityError(`control ${dir} seq ${seq}: authentication failed`, { cause });
  }
  let msg: unknown;
  try {
    msg = JSON.parse(plain);
  } catch (cause) {
    throw new IntegrityError(`control ${dir} seq ${seq}: invalid JSON`, { cause });
  }
  if (typeof msg !== "object" || msg === null || typeof (msg as { t?: unknown }).t !== "string") {
    throw new IntegrityError(`control ${dir} seq ${seq}: not a ${PROTOCOL_NAME} control message`);
  }
  return msg as ControlMessage;
}

/**
 * Per-direction sequence numbers. The sender takes `next()`; the receiver calls `accept(seq)` after
 * `openControl` succeeds, which rejects replays and gaps with IntegrityError.
 */
export class SeqTracker {
  private n = 0;
  constructor(readonly dir: Direction) {}

  /** Sequence number for the next outgoing message. */
  next(): number {
    return this.n++;
  }

  /** Accept an incoming sequence number; anything but the expected one is replay or gap. */
  accept(seq: number): void {
    if (seq !== this.n) {
      throw new IntegrityError(`control ${this.dir}: expected seq ${this.n}, got ${seq}`);
    }
    this.n++;
  }
}

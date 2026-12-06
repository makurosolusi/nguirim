/**
 * CPace (draft-irtf-cfrg-cpace-21) for ristretto255 / SHA-512.
 * Function names follow the draft (Appendix A, sections 7-8) so the code can be read side by side with it.
 */

import { createHash, randomBytes } from "node:crypto";
import { PROTOCOL_NAME } from "@nguirim/shared";
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import { bytesToNumberLE } from "@noble/curves/utils.js";
import { concat, u8 } from "./bytes.util.ts";

const Point = ristretto255.Point;
const utf8 = (s: string) => new TextEncoder().encode(s);
const DSI = utf8("CPaceRistretto255");
const DSI_ISK = utf8("CPaceRistretto255_ISK");
const SHA512_BLOCK_BYTES = 128; // H.s_in_bytes
const GROUP_SIZE_BITS = 252;

/** Associated data of the sender (initiator) and receiver (responder); constants per amendment 12. */
export const AD_SENDER = utf8(`${PROTOCOL_NAME}/s`);
export const AD_RECEIVER = utf8(`${PROTOCOL_NAME}/r`);

/** Which transcript ordering a party uses. */
export type Role = "initiator" | "responder" | "symmetric";

/** CPace aborted: invalid or identity peer point, or a bad scalar. */
export class CPaceError extends Error {
  override name = "CPaceError";
}

const sha512 = (data: Uint8Array): Uint8Array => u8(createHash("sha512").update(data).digest());

/** LEB128 length prefix followed by the data (A.1.1). */
export function prependLen(data: Uint8Array): Uint8Array {
  const len: number[] = [];
  let n = data.length;
  do {
    len.push(n < 128 ? n : (n & 0x7f) | 0x80);
    n >>>= 7;
  } while (n !== 0);
  return concat(Uint8Array.from(len), data);
}

/** Concatenation of length-prefixed fields (A.1.3). */
export const lvCat = (...args: Uint8Array[]): Uint8Array => concat(...args.map(prependLen));

/** Channel identifier CI = lv_cat("nguirim-v1", nameplate). */
export const channelId = (nameplate: string): Uint8Array =>
  lvCat(utf8(PROTOCOL_NAME), utf8(nameplate));

/** lv_cat(DSI, PRS, zero_bytes(len_zpad), CI, sid) (A.2). */
export function generatorString(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): Uint8Array {
  const zpad = Math.max(
    0,
    SHA512_BLOCK_BYTES - 1 - prependLen(prs).length - prependLen(DSI).length,
  );
  return lvCat(DSI, prs, new Uint8Array(zpad), ci, sid);
}

const deriveToCurve = ristretto255_hasher.deriveToCurve;

/** Secret generator: RFC 9496 element derivation of SHA-512(generator_string). */
export function calculateGenerator(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array) {
  if (!deriveToCurve) throw new CPaceError("@noble/curves lacks ristretto255 deriveToCurve");
  return deriveToCurve(sha512(generatorString(prs, ci, sid)));
}

/** Scalar from 32 little-endian bytes with bits >= 252 cleared (section 8.3 sample_scalar). */
export function scalarFromBytes(bytes: Uint8Array): bigint {
  if (bytes.length !== 32) throw new CPaceError(`scalar must be 32 bytes, got ${bytes.length}`);
  const b = Uint8Array.from(bytes);
  b[31] = (b[31] ?? 0) & ((1 << (GROUP_SIZE_BITS - 248)) - 1);
  const s = bytesToNumberLE(b); // < 2^252 < group order, so already reduced
  if (s === 0n) throw new CPaceError("zero scalar");
  return s;
}

/** Fresh random secret scalar. */
export const sampleScalar = (): bigint => scalarFromBytes(u8(randomBytes(32)));

/** encode(y * decode(X)); returns the identity encoding when X does not decode (section 8.3). */
export function scalarMultVfy(y: bigint, X: Uint8Array): Uint8Array {
  let P: InstanceType<typeof Point>;
  try {
    P = Point.fromBytes(X);
  } catch {
    return Point.ZERO.toBytes(); // invalid encoding maps to G.I by spec; caller aborts on G.I
  }
  return P.multiply(y).toBytes();
}

/** Initiator-responder transcript (section 7.1). */
export const transcriptIr = (Ya: Uint8Array, ADa: Uint8Array, Yb: Uint8Array, ADb: Uint8Array) =>
  concat(lvCat(Ya, ADa), lvCat(Yb, ADb));

function lexLarger(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return a.length > b.length;
}

/** Ordered-concatenation transcript for symmetric mode (section 7.2). */
export function transcriptOc(
  Ya: Uint8Array,
  ADa: Uint8Array,
  Yb: Uint8Array,
  ADb: Uint8Array,
): Uint8Array {
  const a = lvCat(Ya, ADa);
  const b = lvCat(Yb, ADb);
  return lexLarger(a, b) ? concat(utf8("oc"), a, b) : concat(utf8("oc"), b, a);
}

/** ISK = H(lv_cat(DSI_ISK, sid, K) || transcript). */
export const deriveIsk = (sid: Uint8Array, K: Uint8Array, transcript: Uint8Array): Uint8Array =>
  sha512(concat(lvCat(DSI_ISK, sid, K), transcript));

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

const isIdentity = (enc: Uint8Array) => enc.every((x) => x === 0); // G.I encodes as 32 zero bytes

/**
 * Start one CPace party: `y` is the 32-byte message to send; `finish` checks the peer's point and
 * returns the 64-byte ISK. With a nguirim AD, the peer must use the other one and the role
 * must match (sender = initiator, receiver = responder).
 * `scalar` is for test vectors only; production callers omit it.
 */
export function cpaceStart(
  p: { prs: Uint8Array; ci: Uint8Array; sid: Uint8Array; ad: Uint8Array },
  scalar: bigint = sampleScalar(),
) {
  const y = calculateGenerator(p.prs, p.ci, p.sid).multiply(scalar).toBytes();
  return {
    y,
    finish(peerY: Uint8Array, peerAd: Uint8Array, role: Role): Uint8Array {
      const want = sameBytes(p.ad, AD_SENDER)
        ? { peerAd: AD_RECEIVER, role: "initiator" }
        : sameBytes(p.ad, AD_RECEIVER)
          ? { peerAd: AD_SENDER, role: "responder" }
          : null;
      if (want && (role !== want.role || !sameBytes(peerAd, want.peerAd))) {
        throw new CPaceError(`peer AD or role does not match nguirim ADs (role ${role})`);
      }
      const K = scalarMultVfy(scalar, peerY);
      if (isIdentity(K)) throw new CPaceError(`peer point is invalid or identity (role ${role})`);
      const t =
        role === "initiator"
          ? transcriptIr(y, p.ad, peerY, peerAd)
          : role === "responder"
            ? transcriptIr(peerY, peerAd, y, p.ad)
            : transcriptOc(y, p.ad, peerY, peerAd);
      return deriveIsk(p.sid, K, t);
    },
  };
}

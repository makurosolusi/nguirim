/**
 * CPace (draft-irtf-cfrg-cpace-21) for ristretto255 / SHA-512.
 * Function names follow the draft (Appendix A, sections 7-8) so the code can be read side by side with it.
 */
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js";
import { bytesToNumberLE } from "@noble/curves/utils.js";
import { createHash, randomBytes } from "node:crypto";

const Point = ristretto255.Point;
const DSI = new TextEncoder().encode("CPaceRistretto255");
const DSI_ISK = new TextEncoder().encode("CPaceRistretto255_ISK");
const SHA512_BLOCK_BYTES = 128; // H.s_in_bytes
const GROUP_SIZE_BITS = 252;

export type Role = "initiator" | "responder" | "symmetric";

export class CPaceError extends Error {}

const sha512 = (data: Uint8Array): Uint8Array => new Uint8Array(createHash("sha512").update(data).digest());

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
};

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

/** lv_cat(DSI, PRS, zero_bytes(len_zpad), CI, sid) (A.2). */
export function generatorString(prs: Uint8Array, ci: Uint8Array, sid: Uint8Array): Uint8Array {
  const zpad = Math.max(0, SHA512_BLOCK_BYTES - 1 - prependLen(prs).length - prependLen(DSI).length);
  return lvCat(DSI, prs, new Uint8Array(zpad), ci, sid);
}

/** Secret generator: RFC 9496 element derivation of SHA-512(generator_string). */
export const calculateGenerator = (prs: Uint8Array, ci: Uint8Array, sid: Uint8Array) =>
  ristretto255_hasher.deriveToCurve!(sha512(generatorString(prs, ci, sid)));

/** Scalar from 32 little-endian bytes with bits >= 252 cleared (section 8.3 sample_scalar). */
export function scalarFromBytes(bytes: Uint8Array): bigint {
  if (bytes.length !== 32) throw new CPaceError("scalar must be 32 bytes");
  const b = Uint8Array.from(bytes);
  b[31]! &= (1 << (GROUP_SIZE_BITS - 248)) - 1;
  const s = bytesToNumberLE(b); // < 2^252 < group order, so already reduced
  if (s === 0n) throw new CPaceError("zero scalar");
  return s;
}

export const sampleScalar = (): bigint => scalarFromBytes(randomBytes(32));

/** encode(y * decode(X)); returns the identity encoding when X does not decode (section 8.3). */
export function scalarMultVfy(y: bigint, X: Uint8Array): Uint8Array {
  let P;
  try {
    P = Point.fromBytes(X);
  } catch {
    return Point.ZERO.toBytes(); // invalid encoding maps to G.I by spec; caller aborts on G.I
  }
  return P.multiply(y).toBytes();
}

export const transcriptIr = (Ya: Uint8Array, ADa: Uint8Array, Yb: Uint8Array, ADb: Uint8Array) =>
  concat(lvCat(Ya, ADa), lvCat(Yb, ADb));

function lexLarger(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return a.length > b.length;
}

export function transcriptOc(Ya: Uint8Array, ADa: Uint8Array, Yb: Uint8Array, ADb: Uint8Array): Uint8Array {
  const a = lvCat(Ya, ADa);
  const b = lvCat(Yb, ADb);
  return lexLarger(a, b) ? concat(new TextEncoder().encode("oc"), a, b) : concat(new TextEncoder().encode("oc"), b, a);
}

/** ISK = H(lv_cat(DSI_ISK, sid, K) || transcript). */
export const deriveIsk = (sid: Uint8Array, K: Uint8Array, transcript: Uint8Array): Uint8Array =>
  sha512(concat(lvCat(DSI_ISK, sid, K), transcript));

const isIdentity = (enc: Uint8Array) => enc.every((x) => x === 0); // G.I encodes as 32 zero bytes

/**
 * One CPace party. `y` is the message to send; `finish` checks the peer's point and returns the 64-byte ISK.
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
      const K = scalarMultVfy(scalar, peerY);
      if (isIdentity(K)) throw new CPaceError("peer point is invalid or identity");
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

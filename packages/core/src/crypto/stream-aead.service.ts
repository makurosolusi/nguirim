/** STREAM-style chunked AES-256-GCM for the data stream (PLAN §2.4). */

import {
  AEAD_TAG_SIZE,
  HEADER_MAGIC,
  HEADER_SIZE,
  MAX_TRANSFER_BYTES,
  PROTOCOL_VERSION,
  RECORD_SIZE,
} from "@nguirim/shared";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { gcmOpen, gcmSeal, importAesKey } from "./aes-gcm.service.ts";
import { randomBytes } from "./bytes.util.ts";
import { IntegrityError } from "./integrity.error.ts";
import { counterNonce } from "./session-keys.service.ts";

const SALT_BYTES = 32;
const SALT_OFFSET = HEADER_SIZE - SALT_BYTES;
const MAGIC = new TextEncoder().encode(HEADER_MAGIC);
const DATA_LABEL = new TextEncoder().encode("nguirim/v1/data/s2r");

const recordCount = (total: number) => Math.max(1, Math.ceil(total / RECORD_SIZE));
/** Plaintext length of record i out of n. */
const recordLen = (total: number, i: number, n: number) =>
  i < n - 1 ? RECORD_SIZE : total - (n - 1) * RECORD_SIZE;

/** Bytes on the wire for a payload: header + payload + one tag per record. */
export function wireBytes(totalPlain: bigint): bigint {
  const r = BigInt(RECORD_SIZE);
  const records = totalPlain === 0n ? 1n : (totalPlain + r - 1n) / r;
  return BigInt(HEADER_SIZE) + totalPlain + BigInt(AEAD_TAG_SIZE) * records;
}

function toSafeLength(v: bigint, what: string): number {
  if (v < 0n || v > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`${what} out of range: ${v}`);
  }
  return Number(v);
}

const dataKey = (isk: Uint8Array, salt: Uint8Array) =>
  importAesKey(hkdf(sha256, isk, salt, DATA_LABEL, 32));

/** AAD = SHA-256(header) || u64 i || u8 last. */
function recordAad(headerHash: Uint8Array, i: number, last: boolean): Uint8Array {
  const aad = new Uint8Array(headerHash.length + 9);
  aad.set(headerHash);
  const v = new DataView(aad.buffer);
  v.setBigUint64(headerHash.length, BigInt(i));
  v.setUint8(headerHash.length + 8, last ? 1 : 0);
  return aad;
}

function buildHeader(total: number, salt: Uint8Array): Uint8Array {
  const h = new Uint8Array(HEADER_SIZE);
  const v = new DataView(h.buffer);
  h.set(MAGIC, 0);
  v.setUint8(4, PROTOCOL_VERSION);
  v.setUint32(8, RECORD_SIZE);
  v.setBigUint64(12, BigInt(total));
  h.set(salt, SALT_OFFSET);
  return h;
}

function checkHeader(h: Uint8Array, expected: bigint): void {
  const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
  if (!MAGIC.every((b, i) => h[i] === b)) throw new IntegrityError("stream header: bad magic");
  if (v.getUint8(4) !== PROTOCOL_VERSION) {
    throw new IntegrityError(`stream header: unsupported version ${v.getUint8(4)}`);
  }
  if (h[5] || h[6] || h[7]) throw new IntegrityError("stream header: reserved bytes not zero");
  if (v.getUint32(8) !== RECORD_SIZE) {
    throw new IntegrityError(`stream header: recordSize ${v.getUint32(8)} != ${RECORD_SIZE}`);
  }
  const total = v.getBigUint64(12);
  if (total !== expected) {
    throw new IntegrityError(`stream header: totalPlain ${total} != expected ${expected}`);
  }
}

/**
 * Encrypt exactly `totalPlain` bytes of input (any chunking) into header + records.
 * `salt` is for golden fixtures only; production callers omit it.
 */
export function createSealStream(
  isk: Uint8Array,
  totalPlain: bigint,
  salt: Uint8Array = randomBytes(SALT_BYTES),
): TransformStream<Uint8Array, Uint8Array> {
  const total = toSafeLength(totalPlain, "seal totalPlain");
  const n = recordCount(total);
  if (salt.length !== SALT_BYTES) throw new RangeError(`salt must be ${SALT_BYTES} bytes`);
  const header = buildHeader(total, salt);
  const headerHash = sha256(header);
  const buf = new Uint8Array(RECORD_SIZE);
  let key: CryptoKey;
  let fill = 0;
  let i = 0;

  // WebCrypto copies `plain` when called, so `buf` may be refilled once the promise settles.
  const sealRecord = (plain: Uint8Array): Promise<Uint8Array> => {
    const nonce = counterNonce(i);
    const aad = recordAad(headerHash, i, i === n - 1);
    i++;
    return gcmSeal(key, nonce, aad, plain);
  };

  return new TransformStream({
    async start(ctl) {
      key = await dataKey(isk, salt);
      ctl.enqueue(header);
      if (total === 0) ctl.enqueue(await sealRecord(new Uint8Array(0)));
    },
    async transform(chunk, ctl) {
      let off = 0;
      while (off < chunk.length) {
        if (i >= n) throw new RangeError(`seal: input exceeds totalPlain ${total}`);
        const take = Math.min(recordLen(total, i, n) - fill, chunk.length - off);
        buf.set(chunk.subarray(off, off + take), fill);
        fill += take;
        off += take;
        if (fill === recordLen(total, i, n)) {
          ctl.enqueue(await sealRecord(buf.subarray(0, fill)));
          fill = 0;
        }
      }
    },
    flush() {
      if (i < n) {
        const got = (i * RECORD_SIZE + fill).toString();
        throw new RangeError(`seal: input ended at ${got} bytes, expected ${total}`);
      }
    },
  });
}

/** Verify and decrypt a sealed stream whose header must announce `expectedPlain` bytes. */
export function createOpenStream(
  isk: Uint8Array,
  expectedPlain: bigint,
): TransformStream<Uint8Array, Uint8Array> {
  // expectedPlain comes from the peer's offer, so out-of-range values are an integrity failure.
  if (expectedPlain < 0n || expectedPlain > BigInt(MAX_TRANSFER_BYTES)) {
    throw new IntegrityError(
      `open: expectedPlain ${expectedPlain} outside 0..${MAX_TRANSFER_BYTES}`,
    );
  }
  const total = Number(expectedPlain);
  const n = recordCount(total);
  const buf = new Uint8Array(RECORD_SIZE + AEAD_TAG_SIZE);
  let fill = 0;
  let i = -1; // -1 = reading the header
  let key: CryptoKey;
  let headerHash = new Uint8Array(0);

  const frameLen = () => (i < 0 ? HEADER_SIZE : recordLen(total, i, n) + AEAD_TAG_SIZE);

  const openRecord = async (frame: Uint8Array): Promise<Uint8Array> => {
    try {
      return await gcmOpen(key, counterNonce(i), recordAad(headerHash, i, i === n - 1), frame);
    } catch (cause) {
      throw new IntegrityError(`stream record ${i}/${n}: authentication failed`, { cause });
    }
  };

  return new TransformStream({
    async transform(chunk, ctl) {
      let off = 0;
      while (off < chunk.length) {
        if (i >= n) throw new IntegrityError(`stream: trailing bytes after record ${n - 1}`);
        const need = frameLen();
        const take = Math.min(need - fill, chunk.length - off);
        buf.set(chunk.subarray(off, off + take), fill);
        fill += take;
        off += take;
        if (fill < need) continue;
        const frame = buf.subarray(0, fill);
        if (i < 0) {
          checkHeader(frame, expectedPlain);
          headerHash = sha256(frame);
          key = await dataKey(isk, frame.subarray(SALT_OFFSET));
        } else {
          const plain = await openRecord(frame);
          if (plain.length) ctl.enqueue(plain);
        }
        i++;
        fill = 0;
      }
    },
    flush() {
      if (i < n) {
        const where = i < 0 ? "in header" : `at record ${i}/${n}`;
        throw new IntegrityError(`stream: ended early ${where}`);
      }
    },
  });
}

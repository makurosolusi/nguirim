/** Byte helpers shared by the crypto and transport services; no runtime-specific APIs. */

/** View any byte view (e.g. a node socket chunk) as a plain Uint8Array without copying. */
export const u8 = (b: { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }) =>
  new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

/**
 * The same bytes typed as ArrayBuffer-backed, which the DOM typings of WebCrypto, fetch and
 * WebSocket require; copies only a SharedArrayBuffer-backed view (never produced here).
 */
export const plainBytes = (b: Uint8Array): Uint8Array<ArrayBuffer> =>
  b.buffer instanceof ArrayBuffer
    ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    : new Uint8Array(b);

/** Concatenate byte arrays into a new array. */
export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Cryptographically secure random bytes (WebCrypto, same in Bun and browsers). */
export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

const B64_SLICE = 0x8000; // keeps String.fromCharCode's argument list small

/** Standard padded base64, as the protocol puts bytes into JSON. */
export function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += B64_SLICE) {
    s += String.fromCharCode(...bytes.subarray(i, i + B64_SLICE));
  }
  return btoa(s);
}

/** Decode base64 from a peer; a non-string or malformed value decodes to no bytes, which callers reject by length. */
export function unb64(s: unknown): Uint8Array {
  if (typeof s !== "string") return new Uint8Array(0);
  let bin: string;
  try {
    bin = atob(s);
  } catch {
    return new Uint8Array(0); // malformed peer input: the empty result fails the caller's length check
  }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

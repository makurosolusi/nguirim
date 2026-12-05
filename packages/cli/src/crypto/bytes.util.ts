/** Byte helpers shared by the crypto services. */

/** View a node Buffer as a plain Uint8Array without copying (Buffer types don't unify under TS 7). */
export const u8 = (b: { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }) =>
  new Uint8Array(b.buffer, b.byteOffset, b.byteLength);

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

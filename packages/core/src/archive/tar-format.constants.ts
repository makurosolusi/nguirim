/** ustar block size in bytes. */
export const BLOCK = 512;

/** Bytes of zero padding needed after `n` bytes to reach a block boundary. */
export function padTo(n: number): number {
  return (BLOCK - (n % BLOCK)) % BLOCK;
}

/** Header checksum: byte sum with the checksum field (148..156) counted as spaces. */
export function headerChecksum(h: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : (h[i] as number);
  return sum;
}

/** Writes `value` as zero-padded octal plus NUL into `len` bytes at `off`. */
export function writeOctal(buf: Uint8Array, off: number, len: number, value: number): void {
  const s = value.toString(8).padStart(len - 1, "0");
  if (s.length > len - 1)
    throw new RangeError(`value ${value} does not fit ${len}-byte octal field`);
  buf.set(new TextEncoder().encode(s), off);
}

/** Parses a NUL/space padded octal field; null when it is not strictly octal. */
export function parseOctal(buf: Uint8Array, off: number, len: number): number | null {
  const s = new TextDecoder("latin1")
    .decode(buf.subarray(off, off + len))
    .replace(/[\0 ]+$/, "")
    .replace(/^ +/, "");
  return /^[0-7]+$/.test(s) ? Number.parseInt(s, 8) : null;
}

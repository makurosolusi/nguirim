import { SourceStreamError, unsafe } from "./archive.error.ts";
import { BLOCK, headerChecksum, padTo, parseOctal } from "./tar-format.constants.ts";

const BODY_CHUNK = 64 * 1024;
const MAX_PAX_BYTES = 16 * 1024;
const IGNORED_PAX_KEYS = new Set(["mtime", "atime", "ctime"]);
const TYPE_NAMES: Record<string, string> = {
  L: "GNU long name",
  K: "GNU long link",
  g: "global PAX header",
  "1": "hard link",
  "2": "symlink",
  "3": "character device",
  "4": "block device",
  "6": "fifo",
};

/** A parsed tar member; `body` must be consumed (or ignored) before advancing the iterator. */
export interface TarEntry {
  path: string;
  kind: "file" | "dir";
  size: number;
  mode: number;
  body: ReadableStream<Uint8Array>;
}

const truncated = () => unsafe("archive is truncated");

type ReadResult =
  | { done: false; value: Uint8Array }
  | { done: true; value?: Uint8Array | undefined };

/**
 * Structural reader contract. Not `ReadableStreamDefaultReader`: bun-types and @types/node declare
 * different read-result types for it, so which one `getReader()` returns depends on the resolved
 * type setup. Both are assignable to this shape.
 */
interface ChunkReader {
  read(): Promise<ReadResult>;
}

/** Buffers a byte stream and hands out exact-length or bounded slices. */
class ByteReader {
  private chunks: Uint8Array[] = [];
  private buffered = 0;
  private done = false;
  constructor(private readonly rd: ChunkReader) {}

  private async fill(): Promise<boolean> {
    if (this.done) return false;
    let r: ReadResult;
    try {
      r = await this.rd.read();
    } catch (cause) {
      throw new SourceStreamError(cause);
    }
    if (r.done) {
      this.done = true;
      return false;
    }
    if (r.value.length > 0) {
      this.chunks.push(r.value);
      this.buffered += r.value.length;
    }
    return true;
  }

  /** Exactly `n` bytes; null on clean EOF before the first byte. */
  async readExact(n: number): Promise<Uint8Array | null> {
    while (this.buffered < n) {
      if (!(await this.fill())) {
        if (this.buffered === 0) return null;
        throw truncated();
      }
    }
    const out = new Uint8Array(n);
    let off = 0;
    while (off < n) {
      const c = this.chunks[0] as Uint8Array;
      const take = Math.min(c.length, n - off);
      out.set(c.subarray(0, take), off);
      off += take;
      if (take === c.length) this.chunks.shift();
      else this.chunks[0] = c.subarray(take);
    }
    this.buffered -= n;
    return out;
  }

  /** Up to `max` bytes (one chunk); null at EOF. */
  async take(max: number): Promise<Uint8Array | null> {
    while (this.buffered === 0) if (!(await this.fill())) return null;
    const c = this.chunks[0] as Uint8Array;
    const out = c.length <= max ? c : c.subarray(0, max);
    if (out === c) this.chunks.shift();
    else this.chunks[0] = c.subarray(max);
    this.buffered -= out.length;
    return out;
  }

  async skip(n: number): Promise<void> {
    for (let left = n; left > 0; ) {
      const c = await this.take(Math.min(left, BODY_CHUNK));
      if (!c) throw truncated();
      left -= c.length;
    }
  }

  async drain(): Promise<void> {
    while (await this.take(BODY_CHUNK));
  }
}

const isZero = (b: Uint8Array): boolean => b.every((x) => x === 0);

function cString(h: Uint8Array, off: number, len: number): Uint8Array {
  const field = h.subarray(off, off + len);
  const nul = field.indexOf(0);
  return nul < 0 ? field : field.subarray(0, nul);
}

const decodeUtf8 = (b: Uint8Array): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch (cause) {
    throw unsafe("entry name is not valid UTF-8", { cause });
  }
};

/** Parses PAX records; only `path` is honoured, timestamps are ignored, anything else is rejected. */
function parsePax(data: Uint8Array): string | undefined {
  let path: string | undefined;
  let pos = 0;
  while (pos < data.length) {
    const sp = data.indexOf(0x20, pos);
    const lenText = sp < 0 ? "" : decodeUtf8(data.subarray(pos, sp));
    const len = /^\d+$/.test(lenText) ? Number(lenText) : Number.NaN;
    if (
      !Number.isInteger(len) ||
      len <= sp - pos + 1 ||
      pos + len > data.length ||
      data[pos + len - 1] !== 0x0a
    ) {
      throw unsafe("malformed PAX record");
    }
    const rec = decodeUtf8(data.subarray(sp + 1, pos + len - 1));
    const eq = rec.indexOf("=");
    if (eq < 0) throw unsafe("malformed PAX record");
    const key = rec.slice(0, eq);
    if (key === "path") path = rec.slice(eq + 1);
    else if (!IGNORED_PAX_KEYS.has(key)) throw unsafe(`unsupported PAX key ${JSON.stringify(key)}`);
    pos += len;
  }
  return path;
}

function parseHeader(h: Uint8Array): { type: string; size: number; mode: number; name: string } {
  const sum = parseOctal(h, 148, 8);
  if (sum === null || sum !== headerChecksum(h)) throw unsafe("bad header checksum");
  if (decodeUtf8(h.subarray(257, 262)) !== "ustar") throw unsafe("not a ustar header");
  const type = String.fromCharCode(h[156] as number);
  const size = parseOctal(h, 124, 12);
  const mode = parseOctal(h, 100, 8);
  if (size === null || mode === null) throw unsafe("malformed numeric header field");
  if (cString(h, 157, 100).length > 0) throw unsafe("link name present");
  const prefix = decodeUtf8(cString(h, 345, 155));
  const base = decodeUtf8(cString(h, 0, 100));
  return { type, size, mode, name: prefix ? `${prefix}/${base}` : base };
}

/**
 * Streams the members of a ustar/PAX tar. Format violations throw UNSAFE_ARCHIVE; errors of the
 * source stream surface as SourceStreamError. After the end blocks the source is drained to EOF
 * so a late source error (integrity failure) is never missed.
 */
export async function* readTar(src: ReadableStream<Uint8Array>): AsyncGenerator<TarEntry> {
  const rd = src.getReader();
  const br = new ByteReader(rd);
  try {
    let paxPath: string | undefined;
    for (;;) {
      const h = await br.readExact(BLOCK);
      if (!h) throw truncated();
      if (isZero(h)) {
        const second = await br.readExact(BLOCK);
        if (!second || !isZero(second)) throw unsafe("malformed end of archive");
        await br.drain();
        return;
      }
      const { type, size, mode, name } = parseHeader(h);
      if (type === "x") {
        if (size > MAX_PAX_BYTES || paxPath !== undefined)
          throw unsafe("oversized or repeated PAX header");
        const data = await br.readExact(size + padTo(size));
        if (!data) throw truncated();
        paxPath = parsePax(data.subarray(0, size));
        continue;
      }
      if (type !== "0" && type !== "\0" && type !== "5") {
        throw unsafe(`unsupported entry type: ${TYPE_NAMES[type] ?? JSON.stringify(type)}`);
      }
      const kind = type === "5" ? "dir" : "file";
      if (mode & 0o7000) throw unsafe("setuid/setgid/sticky bits are not allowed");
      if (kind === "dir" && size !== 0) throw unsafe("directory entry with a body");
      let path = paxPath ?? name;
      paxPath = undefined;
      if (kind === "dir" && path.endsWith("/")) path = path.slice(0, -1);

      let remaining = size;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (remaining === 0) return controller.close();
          const chunk = await br.take(Math.min(remaining, BODY_CHUNK));
          if (!chunk) throw truncated();
          remaining -= chunk.length;
          controller.enqueue(chunk);
        },
      });
      yield { path, kind, size, mode, body };
      await br.skip(remaining + padTo(size));
      remaining = 0;
    }
  } finally {
    // Best-effort release: the error that got us here (if any) is the one worth reporting.
    rd.cancel().then(undefined, () => undefined);
  }
}

import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BLOCK,
  headerChecksum,
  padTo,
  writeOctal,
} from "../../src/archive/tar-format.constants.ts";

const enc = new TextEncoder();

export interface RawEntry {
  name: string;
  type?: string;
  body?: Uint8Array | string;
  mode?: number;
  linkname?: string;
  prefix?: string;
  magic?: string;
  badChecksum?: boolean;
  /** Overrides the size header field (to lie about the body length). */
  size?: number;
}

const bytes = (b: Uint8Array | string | undefined): Uint8Array =>
  typeof b === "string" ? enc.encode(b) : (b ?? new Uint8Array());

/** Builds a raw (possibly hostile) tar from entries; independent of the production writer. */
export function rawTar(entries: RawEntry[], opts: { end?: boolean } = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    const body = bytes(e.body);
    const h = new Uint8Array(BLOCK);
    h.set(enc.encode(e.name), 0);
    writeOctal(h, 100, 8, e.mode ?? 0o644);
    writeOctal(h, 108, 8, 0);
    writeOctal(h, 116, 8, 0);
    writeOctal(h, 124, 12, e.size ?? body.length);
    writeOctal(h, 136, 12, 0);
    h[156] = (e.type ?? "0").charCodeAt(0);
    h.set(enc.encode(e.linkname ?? ""), 157);
    h.set(enc.encode(e.magic ?? "ustar\u000000"), 257);
    h.set(enc.encode(e.prefix ?? ""), 345);
    writeOctal(h, 148, 7, headerChecksum(h) + (e.badChecksum ? 1 : 0));
    h[155] = 0x20;
    parts.push(h, body, new Uint8Array(padTo(body.length)));
  }
  if (opts.end !== false) parts.push(new Uint8Array(2 * BLOCK));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** PAX extended-header body for the given key/value pairs. */
export function paxBody(pairs: Record<string, string>): string {
  return Object.entries(pairs)
    .map(([k, v]) => {
      const rest = ` ${k}=${v}\n`;
      const base = enc.encode(rest).length;
      return `${base + String(base + String(base).length).length}${rest}`;
    })
    .join("");
}

/** Wraps bytes in a stream delivered in `chunk`-sized pieces; optionally errors after `failAfter` bytes. */
export function streamOf(
  data: Uint8Array,
  chunk = 1000,
  failAfter?: number,
): ReadableStream<Uint8Array> {
  let pos = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (failAfter !== undefined && pos >= failAfter) return c.error(new Error("source boom"));
      if (pos >= data.length) return c.close();
      const end = Math.min(pos + chunk, failAfter ?? data.length, data.length);
      c.enqueue(data.slice(pos, end));
      pos = end;
    },
  });
}

/** Collects a stream into one buffer. */
export async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const c of stream) parts.push(c);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Fresh sandbox with an empty `dest` dir; `root` must contain nothing but `dest` afterwards. */
export async function sandbox(): Promise<{ root: string; dest: string }> {
  const root = await mkdtemp(join(tmpdir(), "nguirim-archive-"));
  const dest = join(root, "dest");
  await mkdir(dest);
  return { root, dest };
}

/** Lists names directly under a directory. */
export const ls = (dir: string): Promise<string[]> => readdir(dir);

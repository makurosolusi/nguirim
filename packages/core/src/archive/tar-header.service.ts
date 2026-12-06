/**
 * ustar + PAX member headers for the tar stream, independent of where the bytes come from.
 * Callers must check each `archivePath` with `validateEntryPath` (and `PathCollisionTracker`)
 * first, so the receiver never refuses a tree the sender accepted.
 */

import { BLOCK, headerChecksum, padTo, writeOctal } from "./tar-format.constants.ts";

/** Mode of a regular file member. */
export const MODE_FILE = 0o644;
/** Mode of a directory member. */
export const MODE_DIR = 0o755;
/** Mode of an executable file member. */
export const MODE_EXEC = 0o755;
const USTAR_NAME_MAX = 100;

/** What a member header needs; `archivePath` has no trailing slash. */
export interface TarEntryMeta {
  archivePath: string;
  kind: "file" | "dir";
  size: number;
  mtimeMs: number;
  mode: number;
}

const enc = new TextEncoder();
const NON_ASCII = /[^ -~]/;

function paxRecord(path: string): Uint8Array {
  const body = ` path=${path}\n`;
  const base = enc.encode(body).length;
  const len = base + String(base + String(base).length).length;
  return enc.encode(`${len}${body}`);
}

function header(
  name: string,
  type: string,
  size: number,
  mode: number,
  mtimeMs: number,
): Uint8Array {
  const h = new Uint8Array(BLOCK);
  h.set(enc.encode(name).subarray(0, USTAR_NAME_MAX), 0);
  writeOctal(h, 100, 8, mode);
  writeOctal(h, 108, 8, 0);
  writeOctal(h, 116, 8, 0);
  writeOctal(h, 124, 12, size);
  writeOctal(h, 136, 12, Math.max(0, Math.floor(mtimeMs / 1000)));
  h[156] = type.charCodeAt(0);
  h.set(enc.encode("ustar\u000000"), 257);
  writeOctal(h, 148, 7, headerChecksum(h));
  h[155] = 0x20;
  return h;
}

/** Header blocks of one member: a PAX path record first when the name is not short ASCII. */
export function entryHeaders(e: TarEntryMeta): Uint8Array[] {
  const isDir = e.kind === "dir";
  let name = isDir ? `${e.archivePath}/` : e.archivePath;
  const out: Uint8Array[] = [];
  if (NON_ASCII.test(name) || enc.encode(name).length > USTAR_NAME_MAX) {
    const rec = paxRecord(e.archivePath);
    // The ustar name is only a stand-in for old readers; the PAX path is authoritative.
    name = e.archivePath.replace(/[^ -~]/g, "_").slice(0, USTAR_NAME_MAX - 1) + (isDir ? "/" : "");
    out.push(header("PaxHeader", "x", rec.length, MODE_FILE, e.mtimeMs));
    const padded = new Uint8Array(rec.length + padTo(rec.length));
    padded.set(rec);
    out.push(padded);
  }
  out.push(header(name, isDir ? "5" : "0", e.size, e.mode, e.mtimeMs));
  return out;
}

/** Bytes one member takes in the stream: headers, body and padding. */
export const entryBytes = (e: TarEntryMeta): number =>
  entryHeaders(e).reduce((n, b) => n + b.length, 0) + e.size + padTo(e.size);

/** Bytes of a whole tar of `entries`, including the two-block end marker. */
export const tarBytes = (entries: TarEntryMeta[]): number =>
  entries.reduce((n, e) => n + entryBytes(e), 2 * BLOCK);

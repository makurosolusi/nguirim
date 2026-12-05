import { constants, type FileHandle, lstat, open, readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import { ArchiveError } from "./archive.error.ts";
import { PathCollisionTracker, validateEntryPath } from "./extract-policy.service.ts";
import { BLOCK, headerChecksum, padTo, writeOctal } from "./tar-format.constants.ts";

const READ_CHUNK = 64 * 1024;
const MODE_FILE = 0o644;
const MODE_DIR = 0o755;
const MODE_EXEC = 0o755;
const USTAR_NAME_MAX = 100;

/** One planned tar member; `archivePath` has no trailing slash. */
export interface PlanEntry {
  archivePath: string;
  abs: string;
  kind: "file" | "dir";
  size: number;
  mtimeMs: number;
  mode: number;
}

/** Ordered members plus the exact byte length of the resulting tar stream. */
export interface TarPlan {
  entries: PlanEntry[];
  totalBytes: number;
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

function entryHeaders(e: PlanEntry): Uint8Array[] {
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

const entryBytes = (e: PlanEntry): number =>
  entryHeaders(e).reduce((n, b) => n + b.length, 0) + e.size + padTo(e.size);

/**
 * Walks the inputs and plans a ustar+PAX tar. Symlinks and special files are rejected
 * (skipping would silently lose data); names are checked with the receiver's policy so
 * the receiver never refuses a tree the sender accepted.
 */
export async function planTar(paths: string[]): Promise<TarPlan> {
  const entries: PlanEntry[] = [];
  const tracker = new PathCollisionTracker();

  const visit = async (abs: string, archivePath: string): Promise<void> => {
    const st = await lstat(abs);
    const kind = st.isDirectory() ? "dir" : st.isFile() ? "file" : null;
    if (kind === null) {
      const what = st.isSymbolicLink() ? "a symlink" : "not a regular file or directory";
      throw new ArchiveError(ErrorCode.BAD_REQUEST, `cannot send ${abs}: it is ${what}`);
    }
    let segments: string[];
    try {
      segments = validateEntryPath(archivePath);
    } catch (cause) {
      throw new ArchiveError(
        ErrorCode.BAD_REQUEST,
        `Can't send '${abs}': name not portable — rename it`,
        { cause },
      );
    }
    try {
      tracker.add(segments, kind);
    } catch (cause) {
      throw new ArchiveError(
        ErrorCode.BAD_REQUEST,
        `Can't send '${abs}': another item has the same name`,
        { cause },
      );
    }
    const mode = kind === "dir" ? MODE_DIR : st.mode & 0o111 ? MODE_EXEC : MODE_FILE;
    entries.push({
      archivePath,
      abs,
      kind,
      size: kind === "file" ? st.size : 0,
      mtimeMs: st.mtimeMs,
      mode,
    });
    if (kind === "dir") {
      for (const child of (await readdir(abs)).sort())
        await visit(join(abs, child), `${archivePath}/${child}`);
    }
  };

  for (const p of paths) await visit(resolve(p), basename(resolve(p)));
  return { entries, totalBytes: entries.reduce((n, e) => n + entryBytes(e), 2 * BLOCK) };
}

function assertUnchanged(e: PlanEntry, st: { size: number; mtimeMs: number }): void {
  if (st.size !== e.size || st.mtimeMs !== e.mtimeMs) {
    throw new ArchiveError(ErrorCode.BAD_REQUEST, `${e.abs} changed while it was being sent`);
  }
}

async function* fileBody(e: PlanEntry): AsyncGenerator<Uint8Array> {
  const fh: FileHandle = await open(e.abs, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    assertUnchanged(e, await fh.stat());
    let remaining = e.size;
    while (remaining > 0) {
      const buf = new Uint8Array(Math.min(READ_CHUNK, remaining));
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (bytesRead === 0)
        throw new ArchiveError(ErrorCode.BAD_REQUEST, `${e.abs} shrank while it was being sent`);
      remaining -= bytesRead;
      yield bytesRead === buf.length ? buf : buf.subarray(0, bytesRead);
    }
    assertUnchanged(e, await fh.stat());
  } finally {
    await fh.close();
  }
}

async function* tarChunks(plan: TarPlan): AsyncGenerator<Uint8Array> {
  for (const e of plan.entries) {
    yield* entryHeaders(e);
    if (e.kind === "file") {
      yield* fileBody(e);
      if (padTo(e.size) > 0) yield new Uint8Array(padTo(e.size));
    }
  }
  yield new Uint8Array(2 * BLOCK);
}

/** Streams the planned tar; errors if any file's size or mtime differs from the plan. */
export function createTarStream(plan: TarPlan): ReadableStream<Uint8Array> {
  const it = tarChunks(plan);
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const r = await it.next();
      if (r.done) controller.close();
      else controller.enqueue(r.value);
    },
    async cancel() {
      await it.return(undefined);
    },
  });
}

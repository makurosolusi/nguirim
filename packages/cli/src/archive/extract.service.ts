import * as fsp from "node:fs/promises";
import {
  constants,
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  ArchiveError,
  PathCollisionTracker,
  readTar,
  SourceStreamError,
  TMP_PREFIX,
  unsafe,
  validateEntryPath,
} from "@nguirim/core";
import { ErrorCode } from "@nguirim/shared";

// Bun's bundled node typings predate fs.promises.statfs, which exists at runtime.
const statfs = (
  fsp as unknown as { statfs(path: string): Promise<{ bavail: number; bsize: number }> }
).statfs;
const MODE_FILE = 0o644;
const MODE_EXEC = 0o755;
const MAX_RENAME_ATTEMPTS = 10_000;

/** Result of a successful extraction. */
export interface ExtractResult {
  /** Final top-level names inside destDir (after auto-rename). */
  items: string[];
  files: number;
  bytes: number;
}

export interface ExtractOptions {
  /** Maximum total file bytes accepted. */
  maxBytes: number;
  /** Overwrite same-named files (merging into existing folders) instead of auto-renaming. */
  force: boolean;
  /** Maximum number of entries (default 100000). */
  maxEntries?: number;
  /** Sink for non-fatal cleanup warnings (their text contains paths); default `console.warn`. */
  warn?: (message: string) => void;
}

/** True when the filesystem holding `dir` (or its nearest existing parent) has at least `bytes` free. */
export async function hasFreeSpace(dir: string, bytes: number): Promise<boolean> {
  let probe = dir;
  for (;;) {
    try {
      const s = await statfs(probe);
      return s.bavail * s.bsize >= bytes;
    } catch (cause) {
      const parent = dirname(probe);
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT" || parent === probe) {
        throw new ArchiveError(ErrorCode.INTERNAL, `cannot check free space of ${dir}`, { cause });
      }
      probe = parent;
    }
  }
}

/** `name (n).ext` for files, `name (n)` for directories. */
function candidate(name: string, kind: "file" | "dir", n: number): string {
  if (n === 0) return name;
  const dot = name.lastIndexOf(".");
  return kind === "file" && dot > 0
    ? `${name.slice(0, dot)} (${n})${name.slice(dot)}`
    : `${name} (${n})`;
}

const errCode = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code;
const TAKEN = new Set(["EEXIST", "ENOTEMPTY"]);
const DEFAULT_MAX_ENTRIES = 100_000;
const STALE_TMP_MS = 60 * 60 * 1000;

/** Moves a file to `dest` without ever overwriting: hard link (atomic, fails if taken), copy as fallback. */
async function moveFileExclusive(src: string, dest: string): Promise<void> {
  try {
    await link(src, dest);
  } catch (e) {
    if (errCode(e) === "EEXIST") throw e;
    await copyFile(src, dest, constants.COPYFILE_EXCL); // filesystem without hard links
  }
  await unlink(src);
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    if (errCode(e) === "ENOENT") return false;
    throw e;
  }
}

/** `--force`: moves `src` onto `dest`; directories merge (same-named files are overwritten, others stay). */
async function mergeInto(src: string, dest: string): Promise<void> {
  const [from, to] = [await lstat(src), await lstat(dest).catch(() => null)];
  if (from.isDirectory() && to?.isDirectory()) {
    for (const child of await readdir(src)) await mergeInto(join(src, child), join(dest, child));
    return;
  }
  if (to) await rm(dest, { recursive: true, force: true }); // file vs directory: incoming wins
  await rename(src, dest);
}

/** Moves one top-level entry into destDir; returns the final name. */
async function place(
  tmp: string,
  destDir: string,
  name: string,
  kind: "file" | "dir",
  force: boolean,
) {
  const src = join(tmp, name);
  if (force) {
    await mergeInto(src, join(destDir, name));
    return name;
  }
  for (let n = 0; n < MAX_RENAME_ATTEMPTS; n++) {
    const finalName = candidate(name, kind, n);
    const dest = join(destDir, finalName);
    try {
      if (kind === "file") await moveFileExclusive(src, dest);
      // ponytail: dir rename has a tiny check-then-rename race that could replace a dir created
      // empty in between; atomic no-replace rename needs renameat2/RENAME_NOREPLACE (unavailable in node).
      else if (await exists(dest)) continue;
      else await rename(src, dest);
      return finalName;
    } catch (e) {
      if (!TAKEN.has(errCode(e) ?? "")) throw e;
    }
  }
  throw new ArchiveError(
    ErrorCode.INTERNAL,
    `no free name for ${JSON.stringify(name)} in ${destDir}`,
  );
}

/** Writes the whole chunk, looping over short writes. */
export async function writeFully(
  fh: { write(buf: Uint8Array, off: number, len: number): Promise<{ bytesWritten: number }> },
  chunk: Uint8Array,
): Promise<void> {
  for (let off = 0; off < chunk.length; ) {
    const { bytesWritten } = await fh.write(chunk, off, chunk.length - off);
    if (bytesWritten <= 0) throw new Error("write made no progress");
    off += bytesWritten;
  }
}

/** Removes `.nguirim-tmp-*` dirs older than an hour left behind by crashed runs; never throws. */
async function sweepStaleTmp(destDir: string, warn: (m: string) => void): Promise<void> {
  try {
    for (const name of await readdir(destDir)) {
      if (!name.startsWith(TMP_PREFIX)) continue;
      const p = join(destDir, name);
      if (Date.now() - (await lstat(p)).mtimeMs > STALE_TMP_MS)
        await rm(p, { recursive: true, force: true });
    }
  } catch (err) {
    warn(`could not sweep stale temp dirs in ${destDir}: ${(err as Error).message}`);
  }
}

async function removeTmp(tmp: string, warn: (m: string) => void): Promise<void> {
  try {
    await rm(tmp, { recursive: true, force: true });
  } catch (err) {
    warn(`could not remove temp dir ${tmp}: ${(err as Error).message}`);
  }
}

async function writeFile(
  path: string,
  mode: number,
  body: ReadableStream<Uint8Array>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const fh = await open(path, "wx", mode);
  try {
    for await (const chunk of body) await writeFully(fh, chunk);
  } finally {
    await fh.close();
  }
}

/**
 * Extracts a tar stream into destDir via a `.nguirim-tmp-*` scratch dir, moving entries to their
 * final (auto-renamed, or merged over existing ones with `force`) names only after the source ended cleanly.
 * Policy violations throw UNSAFE_ARCHIVE, filesystem failures INTERNAL; an error of the source
 * stream is rethrown unchanged (it already carries its own typed code). The scratch dir is
 * always removed.
 */
export async function extractTar(
  src: ReadableStream<Uint8Array>,
  destDir: string,
  opts: ExtractOptions,
): Promise<ExtractResult> {
  await mkdir(destDir, { recursive: true });
  const warn = opts.warn ?? console.warn;
  await sweepStaleTmp(destDir, warn);
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
  let entries = 0;
  const tmp = await mkdtemp(join(destDir, TMP_PREFIX));
  try {
    const tracker = new PathCollisionTracker();
    const top = new Map<string, "file" | "dir">();
    let files = 0;
    let bytes = 0;
    for await (const e of readTar(src)) {
      if (++entries > maxEntries) throw unsafe(`archive has more than ${maxEntries} entries`);
      const segs = validateEntryPath(e.path);
      tracker.add(segs, e.kind);
      const first = segs[0] as string;
      top.set(first, segs.length > 1 ? "dir" : e.kind);
      const target = join(tmp, ...segs);
      if (e.kind === "dir") {
        await mkdir(target, { recursive: true });
        continue;
      }
      if (bytes + e.size > opts.maxBytes)
        throw unsafe(`archive exceeds the ${opts.maxBytes} byte limit`);
      await writeFile(target, e.mode & 0o111 ? MODE_EXEC : MODE_FILE, e.body);
      files++;
      bytes += e.size;
    }
    const items: string[] = [];
    for (const [name, kind] of top) items.push(await place(tmp, destDir, name, kind, opts.force));
    return { items, files, bytes };
  } catch (err) {
    if (err instanceof SourceStreamError) throw err.cause;
    if (err instanceof ArchiveError) throw err;
    throw new ArchiveError(ErrorCode.INTERNAL, `extraction into ${destDir} failed`, { cause: err });
  } finally {
    await removeTmp(tmp, warn);
  }
}

// Tar stream from browser Files via core tar-header, checked with the receiver's path policy.
import {
  BLOCK,
  entryHeaders,
  MODE_DIR,
  MODE_FILE,
  type OfferInfo,
  PathCollisionTracker,
  padTo,
  type TarEntryMeta,
  tarBytes,
  unsafe,
  validateEntryPath,
} from "@nguirim/core";
import type { PickedFile } from "./files.picker.ts";
import { UserError } from "./messages.ts";

/** Bidi controls and marks: they make a name read differently from what it is (e.g. `gpj.exe`). */
export const BIDI_CHARS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** One planned member; files carry their `File`. */
interface PlanEntry extends TarEntryMeta {
  file?: File;
}

/** What the sender offers plus the payload stream, called once. */
export interface FilesSource {
  offer: OfferInfo;
  payload(): ReadableStream<Uint8Array>;
}

/** A ReadableStream over an async iterator; cancelling the stream returns the iterator. */
export function streamOf<T>(it: AsyncIterator<T>): ReadableStream<T> {
  return new ReadableStream<T>({
    async pull(c) {
      const r = await it.next();
      if (r.done) c.close();
      else c.enqueue(r.value);
    },
    async cancel() {
      await it.return?.();
    },
  });
}

/** Segments of `path`, refused like the receiver would (core policy plus bidi controls). */
export function checkedPath(path: string): string[] {
  const segments = validateEntryPath(path);
  if (BIDI_CHARS.test(path)) throw unsafe(`bidi control character in ${JSON.stringify(path)}`);
  return segments;
}

/** Plan a tar of `picked` (folders get directory members like the CLI's); throws UserError on unportable names. */
export function planFiles(picked: PickedFile[]): FilesSource {
  const tracker = new PathCollisionTracker();
  const entries: PlanEntry[] = [];
  const dirs = new Set<string>();
  const tops = new Set<string>();
  const add = (archivePath: string, kind: "file" | "dir", file?: File) => {
    let segments: string[];
    try {
      segments = checkedPath(archivePath);
      tracker.add(segments, kind);
    } catch (cause) {
      throw new UserError(
        `Can't send "${archivePath}": rename it — the name is not portable or used twice.`,
        { cause },
      );
    }
    tops.add(segments[0] as string);
    const mtimeMs = file?.lastModified ?? Date.now();
    const size = file?.size ?? 0;
    entries.push({
      archivePath,
      kind,
      size,
      mtimeMs,
      mode: kind === "dir" ? MODE_DIR : MODE_FILE,
      file,
    });
  };
  for (const { file, path } of picked) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (!dirs.has(dir)) {
        dirs.add(dir);
        add(dir, "dir");
      }
    }
    add(path, "file", file);
  }
  if (picked.length === 0) throw new UserError("Nothing to send — pick files or a folder.");
  const [only] = tops;
  const files = entries.filter((e) => e.kind === "file");
  const offer: OfferInfo = {
    kind: "files",
    name: tops.size === 1 && only ? only : `${tops.size} items`,
    fileCount: files.length,
    bytes: tarBytes(entries),
    size: files.reduce((n, e) => n + e.size, 0),
  };
  return { offer, payload: () => streamOf(tarChunks(entries)) };
}

async function* fileBody(e: PlanEntry): AsyncGenerator<Uint8Array> {
  let read = 0;
  for await (const chunk of (e.file as File).stream()) {
    read += chunk.length;
    if (read > e.size) break;
    yield chunk;
  }
  // The header already promised `size` bytes; a file edited meanwhile would corrupt the stream.
  if (read !== e.size) throw new UserError(`"${e.archivePath}" changed while it was being sent.`);
}

async function* tarChunks(entries: PlanEntry[]): AsyncGenerator<Uint8Array> {
  for (const e of entries) {
    yield* entryHeaders(e);
    if (e.kind === "file") {
      yield* fileBody(e);
      if (padTo(e.size) > 0) yield new Uint8Array(padTo(e.size));
    }
  }
  yield new Uint8Array(2 * BLOCK);
}

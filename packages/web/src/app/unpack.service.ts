// Received tar → one file's bytes or a store-only zip, with core path validation and collision checks.
import {
  ArchiveError,
  MODE_FILE,
  type OfferInfo,
  PathCollisionTracker,
  type ReceiveSession,
  readTar,
  SourceStreamError,
  tarBytes,
  unsafe,
} from "@nguirim/core";
import { ErrorCode } from "@nguirim/shared";
import type { Sink } from "./download.service.ts";
import { TOO_MANY_FILES } from "./messages.ts";
import { checkedPath, streamOf } from "./tar-files.service.ts";
import { ZIP_MAX_ENTRIES, type ZipPart, zipStore } from "./zip-store.service.ts";

/** How an offer is saved: as the single file itself, or as `<name>.zip`. */
export interface SavePlan {
  name: string;
  zip: boolean;
  /** Exact bytes of the saved file when known (single file). */
  size?: number;
}

/**
 * How to save `offer`; refuses (UNSAFE_ARCHIVE) a name that is not one portable path segment and
 * more files than a zip holds, before anything is opened. A lone top-level file is the only offer
 * whose tar is exactly one member of `size` bytes named `name`; any folder adds a directory member,
 * so the length tells the cases apart before any byte.
 */
export function savePlan(offer: OfferInfo): SavePlan {
  const { name, size, bytes, fileCount } = offer;
  if (checkedPath(name).length !== 1) throw unsafe(`offer name ${JSON.stringify(name)} is a path`);
  if (offer.kind === "text") return { name: `${name}.txt`, zip: false, size: bytes };
  if (fileCount > ZIP_MAX_ENTRIES) throw new ArchiveError(ErrorCode.UNSAFE_ARCHIVE, TOO_MANY_FILES);
  const lone =
    size !== undefined &&
    fileCount === 1 &&
    tarBytes([{ archivePath: name, kind: "file", size, mtimeMs: 0, mode: MODE_FILE }]) === bytes;
  if (lone) return { name, zip: false, size };
  return { name: `${name}.zip`, zip: true };
}

/** The receiver side of a session, as far as saving needs it. */
type Accepting = Pick<ReceiveSession, "offer" | "accept">;

/**
 * Receive `s` into `sink`: committed only after the stream ended clean; any failure (including
 * accept() failing before the stream starts) aborts the sink, so no file or download is left.
 */
export async function saveInto(s: Accepting, sink: Sink, plan: SavePlan): Promise<void> {
  try {
    await s.accept(async (plain) => {
      await unpack(plain, plan, s.offer.kind).pipeTo(sink.writable);
      await sink.commit();
    });
  } catch (err) {
    await sink.abort(err); // idempotent; after a commit it is a no-op
    throw err;
  }
}

/** Rethrow upstream failures (integrity) as themselves, archive policy errors as they are. */
async function* unwrap<T>(gen: AsyncGenerator<T>): AsyncGenerator<T> {
  try {
    yield* gen;
  } catch (err) {
    throw err instanceof SourceStreamError ? err.cause : err;
  }
}

async function* single(plain: ReadableStream<Uint8Array>, name: string) {
  let seen = false;
  for await (const e of readTar(plain)) {
    checkedPath(e.path);
    if (seen || e.kind !== "file" || e.path !== name)
      throw unsafe(`expected only the file ${JSON.stringify(name)}`);
    seen = true;
    yield* e.body;
  }
  if (!seen) throw unsafe("the archive is empty");
}

async function* zipParts(plain: ReadableStream<Uint8Array>): AsyncGenerator<ZipPart> {
  const tracker = new PathCollisionTracker();
  let count = 0;
  for await (const e of readTar(plain)) {
    if (++count > ZIP_MAX_ENTRIES) throw new ArchiveError(ErrorCode.UNSAFE_ARCHIVE, TOO_MANY_FILES);
    tracker.add(checkedPath(e.path), e.kind);
    yield { kind: "start", name: e.kind === "dir" ? `${e.path}/` : e.path };
    for await (const chunk of e.body) yield { kind: "data", chunk };
    yield { kind: "end" };
  }
}

/** The bytes to save for `plain` (decrypted tar, or raw text) under `plan`. */
export function unpack(
  plain: ReadableStream<Uint8Array>,
  plan: SavePlan,
  kind: OfferInfo["kind"],
): ReadableStream<Uint8Array> {
  if (kind === "text") return plain;
  if (!plan.zip) return streamOf(unwrap(single(plain, plan.name)));
  return streamOf(unwrap(zipParts(plain))).pipeThrough(zipStore());
}

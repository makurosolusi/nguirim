import { unsafe } from "./archive.error.ts";

const MAX_PATH_BYTES = 4096;
const MAX_SEGMENT_BYTES = 255;
const utf8Length = (s: string) => new TextEncoder().encode(s).length;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
// Control chars, Windows-invalid chars, ':' (drive letters, streams) and '\' (separator tricks).
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is rejected
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f<>:"\\|?*]/;

/** Name prefix of the extraction scratch dir; archives may not use it as a top-level name. */
export const TMP_PREFIX = ".nguirim-tmp-";

/** Validates an archive-relative path (no trailing slash) and returns its segments; throws UNSAFE_ARCHIVE. */
export function validateEntryPath(raw: string): string[] {
  if (raw.length === 0) throw unsafe("empty entry path");
  if (utf8Length(raw) > MAX_PATH_BYTES) throw unsafe("entry path too long");
  const shown = JSON.stringify(raw);
  const segments = raw.split("/");
  for (const s of segments) {
    if (s === "") throw unsafe(`empty path segment (absolute, UNC or doubled slash) in ${shown}`);
    if (s === "." || s === "..") throw unsafe(`relative segment in ${shown}`);
    if (FORBIDDEN_CHARS.test(s)) throw unsafe(`forbidden character in ${shown}`);
    if (/[. ]$/.test(s)) throw unsafe(`segment ends with dot or space in ${shown}`);
    if (WINDOWS_RESERVED.test((s.split(".")[0] as string).trimEnd()))
      throw unsafe(`reserved name in ${shown}`);
    if (utf8Length(s) > MAX_SEGMENT_BYTES) throw unsafe(`segment too long in ${shown}`);
  }
  if ((segments[0] as string).toLowerCase().startsWith(TMP_PREFIX))
    throw unsafe("reserved top-level name");
  return segments;
}

const fold = (s: string): string => s.normalize("NFC").toLowerCase();

/** Detects duplicate paths, case-insensitive / NFC-NFD collisions and file-vs-directory conflicts. */
export class PathCollisionTracker {
  private readonly kinds = new Map<string, "file" | "dir">();
  private readonly explicit = new Set<string>();

  /** Registers an entry; throws UNSAFE_ARCHIVE on any collision. */
  add(segments: string[], kind: "file" | "dir"): void {
    const shown = JSON.stringify(segments.join("/"));
    let key = "";
    for (let i = 0; i < segments.length - 1; i++) {
      key += `${fold(segments[i] as string)}/`;
      const seen = this.kinds.get(key);
      if (seen === "file") throw unsafe(`path ${shown} nests under a file`);
      if (seen === undefined) this.kinds.set(key, "dir");
    }
    key += `${fold(segments[segments.length - 1] as string)}/`;
    const existing = this.kinds.get(key);
    if (
      existing !== undefined &&
      (this.explicit.has(key) || kind === "file" || existing === "file")
    ) {
      throw unsafe(`duplicate or colliding path ${shown}`);
    }
    this.kinds.set(key, kind);
    this.explicit.add(key);
  }
}

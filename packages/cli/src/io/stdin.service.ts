import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFully } from "../archive/extract.service.ts";

/** A spooled stream: known size, re-readable, removable. */
export interface Spool {
  size: number;
  stream(): ReadableStream<Uint8Array>;
  cleanup(): Promise<void>;
}

/** Copies a stream to a temp file so its size is known before the offer is made. */
export async function spoolToTemp(src: ReadableStream<Uint8Array>): Promise<Spool> {
  const dir = await mkdtemp(join(tmpdir(), "nguirim-"));
  const path = join(dir, "stdin");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const fh = await open(path, "wx", 0o600);
    let size = 0;
    try {
      for await (const chunk of src) {
        await writeFully(fh, chunk);
        size += chunk.length;
      }
    } finally {
      await fh.close();
    }
    return { size, stream: () => Bun.file(path).stream(), cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

/** A spool over in-memory bytes (text given as an argument or read from the clipboard). */
export function spoolFromBytes(bytes: Uint8Array): Spool {
  return {
    size: bytes.length,
    stream: () => new Blob([bytes]).stream(),
    cleanup: async () => {},
  };
}

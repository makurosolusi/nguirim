import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorCode, MAX_TRANSFER_BYTES } from "@nguirim/shared";
import { writeFully } from "../archive/extract.service.ts";
import { CliError } from "./exit.service.ts";

/** A spooled stream: known size, re-readable, removable. */
export interface Spool {
  size: number;
  stream(): ReadableStream<Uint8Array>;
  cleanup(): Promise<void>;
}

/** Copies a stream to a temp file so its size is known before the offer is made. */
export async function spoolToTemp(
  src: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  maxBytes: number = MAX_TRANSFER_BYTES,
): Promise<Spool> {
  const dir = await mkdtemp(join(tmpdir(), "nguirim-"));
  const path = join(dir, "stdin");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const fh = await open(path, "wx", 0o600);
    let size = 0;
    try {
      for await (const chunk of src) {
        signal?.throwIfAborted();
        size += chunk.length;
        if (size > maxBytes)
          throw new CliError(
            ErrorCode.TOO_LARGE,
            "Input is larger than the 2 GiB limit — send it as a file instead.",
          );
        await writeFully(fh, chunk);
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

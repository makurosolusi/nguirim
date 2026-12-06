// Save-to-disk tiers: a) File System Access picker, b) Service Worker stream, c) in-memory Blob.
import { TOO_BIG_FOR_BROWSER } from "./messages.ts";

/** Largest download the Blob tier accepts (200 MB until measured on real phones). */
export const BLOB_CAP_BYTES = 200 * 1024 * 1024;
/** URL prefix the Service Worker serves; must match sw.ts. */
export const SW_DOWNLOAD_PATH = "/app/dl/";
/** How long to wait for the Service Worker to acknowledge a stream before using the next tier. */
export const SW_REGISTER_TIMEOUT_MS = 3000;

/** Which way a file reaches the disk. */
export type Tier = "picker" | "sw" | "blob";

/** A download that cannot start or continue; `message` is a plain sentence for the user. */
export class DownloadError extends Error {
  override name = "DownloadError";
  constructor(
    readonly code: "TOO_BIG" | "CANCELLED" | "SW_UNAVAILABLE",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Where a download goes: write chunks to `writable`, then `commit()` once the data is verified. */
export interface Sink {
  tier: Tier;
  /** Closing it does NOT finish the file; only `commit()` does, so the caller can verify first. */
  writable: WritableStream<Uint8Array>;
  /** Finish the file (tier a: close; b: end the response; c: offer the blob). */
  commit(): Promise<void>;
  /**
   * Discard the download: no file (a), failed download (b), no URL (c). Safe to call twice. */
  abort(reason?: unknown): Promise<void>;
}

interface SaveHandle {
  createWritable(): Promise<WritableStream<Uint8Array>>;
}
/** The browser pieces the tiers need; injectable for tests. */
export interface DownloadEnv {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<SaveHandle>;
  /** The Service Worker controlling this page, if any. */
  controller: { postMessage(message: unknown, transfer: Transferable[]): void } | null;
  /** Navigate a hidden iframe to `url`; returns a function that removes it. */
  startIframeDownload(url: string): () => void;
  /** Offer `blob` as a file download named `name`. */
  saveBlob(blob: Blob, name: string): void;
}

/** The real browser environment. */
export function browserEnv(): DownloadEnv {
  const w = window as unknown as Pick<DownloadEnv, "showSaveFilePicker">;
  return {
    showSaveFilePicker: w.showSaveFilePicker?.bind(window),
    controller: navigator.serviceWorker?.controller ?? null,
    startIframeDownload(url) {
      const frame = document.createElement("iframe");
      frame.hidden = true;
      frame.src = url;
      document.body.append(frame);
      return () => frame.remove();
    },
    saveBlob(blob, name) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  };
}

/** The best tier available: picker, then SW controller, then Blob. */
export function detectTier(env: DownloadEnv): Tier {
  if (env.showSaveFilePicker) return "picker";
  return env.controller ? "sw" : "blob";
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

function makeSink(
  tier: Tier,
  put: (chunk: Uint8Array) => Promise<void>,
  finish: () => Promise<void>,
  fail: (reason: unknown) => Promise<void>,
): Sink {
  let ended = false;
  const failOnce = async (reason?: unknown) => {
    if (ended) return;
    ended = true;
    await fail(reason);
  };
  return {
    tier,
    writable: new WritableStream<Uint8Array>({ write: put, abort: failOnce }),
    async commit() {
      if (ended) throw new DownloadError("CANCELLED", "The download was already ended.");
      ended = true;
      await finish();
    },
    abort: failOnce,
  };
}

async function pickerSink(env: DownloadEnv, name: string): Promise<Sink> {
  const handle = await env.showSaveFilePicker?.({ suggestedName: name });
  const writer = (await handle?.createWritable())?.getWriter();
  if (!writer) throw new Error("Save picker returned no file.");
  return makeSink(
    "picker",
    (chunk) => writer.write(chunk),
    () => writer.close(),
    (reason) => writer.abort(reason),
  );
}

async function swSink(env: DownloadEnv, name: string, size?: number): Promise<Sink> {
  const id = crypto.randomUUID();
  const { port1, port2 } = new MessageChannel();
  let waiter: { ok: () => void; fail: (e: Error) => void } | undefined;
  let pulls = 0;
  let cancelled = false;
  let removeFrame = () => {};
  const close = () => {
    port1.close();
    removeFrame();
  };
  const registered = new Promise<void>((ok) => {
    port1.onmessage = (ev) => {
      if (ev.data === "registered") ok();
      else if (ev.data === "ended")
        close(); // the SW has the terminal message; only now is it safe to close
      else if (ev.data === "pull") {
        pulls++;
        waiter?.ok();
      } else if (ev.data === "cancel") {
        cancelled = true;
        waiter?.fail(new DownloadError("CANCELLED", "The download was cancelled."));
      }
    };
  });
  env.controller?.postMessage({ type: "start", id, name, size }, [port2]);
  // The SW must know the stream before the iframe asks for it; a dead SW must not hang Save.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, fail) => {
    timer = setTimeout(
      () => fail(new DownloadError("SW_UNAVAILABLE", "The download helper did not answer.")),
      SW_REGISTER_TIMEOUT_MS,
    );
  });
  try {
    await Promise.race([registered, timeout]);
  } catch (e) {
    port1.close();
    throw e;
  } finally {
    clearTimeout(timer);
  }
  removeFrame = env.startIframeDownload(`${SW_DOWNLOAD_PATH}${id}`);

  const pull = () =>
    new Promise<void>((ok, fail) => {
      if (cancelled) return fail(new DownloadError("CANCELLED", "The download was cancelled."));
      if (pulls > 0) return ok();
      waiter = { ok, fail };
    }).then(() => {
      pulls--;
    });
  return makeSink(
    "sw",
    async (chunk) => {
      await pull();
      // A transferred view would detach (or move) more than the caller's bytes.
      const own = chunk.byteLength === chunk.buffer.byteLength ? chunk : chunk.slice();
      port1.postMessage({ chunk: own.buffer }, [own.buffer]);
    },
    async () => {
      await pull();
      port1.postMessage({ done: true });
    },
    async () => {
      port1.postMessage({ error: true });
    },
  );
}

function blobSink(env: DownloadEnv, name: string): Sink {
  const parts: Uint8Array[] = [];
  let bytes = 0;
  return makeSink(
    "blob",
    async (chunk) => {
      bytes += chunk.length;
      if (bytes > BLOB_CAP_BYTES) throw new DownloadError("TOO_BIG", TOO_BIG_FOR_BROWSER);
      parts.push(chunk);
    },
    async () => env.saveBlob(new Blob(parts as BlobPart[]), name),
    async () => {
      parts.length = 0;
    },
  );
}

/**
 * Open a download for `name` (`size` in bytes when known). Call it from the Save click: the picker
 * needs the user gesture. Rejects with DownloadError TOO_BIG when only the Blob tier is left and
 * the file is over BLOB_CAP_BYTES, CANCELLED when the user closes the picker. If the Service Worker
 * does not answer within SW_REGISTER_TIMEOUT_MS the Blob tier is used instead.
 * Callers MUST call `sink.abort()` on any failure of the pipe feeding `writable`: a failed pipe
 * errors the stream but does not abort the underlying download, which would then hang or leave a file.
 */
export async function openDownload(
  name: string,
  size?: number,
  env: DownloadEnv = browserEnv(),
): Promise<Sink> {
  if (detectTier(env) === "picker") {
    try {
      return await pickerSink(env, name);
    } catch (e) {
      if (isAbort(e)) throw new DownloadError("CANCELLED", "No file was chosen.", { cause: e });
      // The picker can fail without a gesture or inside a frame; the next tier still works.
      env = { ...env, showSaveFilePicker: undefined };
    }
  }
  if (env.controller) {
    try {
      return await swSink(env, name, size);
    } catch (e) {
      if (!(e instanceof DownloadError && e.code === "SW_UNAVAILABLE")) throw e;
      // No answer from the SW: fall through to the Blob tier (which has its size cap).
    }
  }
  if (size !== undefined && size > BLOB_CAP_BYTES) {
    throw new DownloadError("TOO_BIG", TOO_BIG_FOR_BROWSER);
  }
  return blobSink(env, name);
}

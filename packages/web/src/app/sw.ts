// Service Worker: streams a download that the page feeds over a MessageChannel. No caching, no offline.
export {}; // makes this file a module for the type-checker; the bundle has no exports

// The DOM lib is on for the page code, so the worker scope is typed by hand (only what is used).
interface WorkerEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
  respondWith(r: Response | Promise<Response>): void;
  request: Request;
  data: { type?: string; id?: unknown; name?: unknown; size?: unknown } | null;
  ports: MessagePort[];
}
const sw = self as unknown as {
  addEventListener(type: string, listener: (e: WorkerEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
};

type PageMessage = { chunk?: ArrayBuffer; done?: true; error?: true };
interface Registered {
  port: MessagePort;
  name: string;
  size?: number;
  /** Body controller, once the fetch arrived. */
  ctrl?: ReadableStreamDefaultController<Uint8Array>;
  /** Resolves the outstanding pull. */
  reply?: (m: PageMessage) => void;
  /** The page aborted (possibly before any fetch or pull). */
  failed: boolean;
  ttl?: ReturnType<typeof setTimeout>;
}
const DOWNLOAD_PATH = /^\/app\/dl\/([\w-]+)$/;
/** A registered stream nobody fetched within this time is dropped (the page gave up or crashed). */
const REGISTRATION_TTL_MS = 60_000;
const streams = new Map<string, Registered>();

sw.addEventListener("install", () => sw.skipWaiting());
sw.addEventListener("activate", (e) => e.waitUntil(sw.clients.claim()));

sw.addEventListener("message", (e) => {
  const { type, id, name, size } = e.data ?? {};
  const port = e.ports[0]; // not e.data.port: ports only arrive in the transfer list
  if (type !== "start" || typeof id !== "string" || typeof name !== "string" || !port) return;
  const entry: Registered = {
    port,
    name,
    size: typeof size === "number" ? size : undefined,
    failed: false,
  };
  // Listen from registration on: an abort must reach the stream even when no pull is waiting.
  port.onmessage = (ev) => {
    const m: PageMessage = ev.data;
    if (m.error) {
      entry.failed = true;
      entry.ctrl?.error(new Error("The sender stopped the download."));
      port.postMessage("ended");
    }
    entry.reply?.(m);
  };
  entry.ttl = setTimeout(() => {
    streams.delete(id);
    port.close();
  }, REGISTRATION_TTL_MS);
  streams.set(id, entry);
  port.postMessage("registered");
});

sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const id = url.origin === sw.location.origin ? DOWNLOAD_PATH.exec(url.pathname)?.[1] : undefined;
  const entry = id ? streams.get(id) : undefined;
  if (!id || !entry) return; // everything else goes to the network untouched
  streams.delete(id);
  clearTimeout(entry.ttl);
  e.respondWith(stream(entry));
});

/** RFC 5987 value: UTF-8, percent-encoded, with the characters encodeURIComponent leaves (`'()*`) too. */
const encodeFilename = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function stream(entry: Registered): Response {
  const { port, name, size } = entry;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      entry.ctrl = c;
      if (entry.failed) c.error(new Error("The sender stopped the download."));
    },
    async pull(c) {
      const m = await new Promise<PageMessage>((ok) => {
        entry.reply = ok;
        port.postMessage("pull");
      });
      if (m.done) {
        c.close();
        port.postMessage("ended");
      } else if (m.chunk) c.enqueue(new Uint8Array(m.chunk));
      // m.error was already handled by the port listener (the stream is errored).
    },
    cancel() {
      port.postMessage("cancel");
    },
  });
  const headers = new Headers({
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename*=UTF-8''${encodeFilename(name)}`,
    "x-content-type-options": "nosniff",
  });
  if (size !== undefined) headers.set("content-length", String(size));
  return new Response(body, { headers });
}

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

interface Registered {
  port: MessagePort;
  name: string;
  size?: number;
}
const DOWNLOAD_PATH = /^\/app\/dl\/([\w-]+)$/;
const streams = new Map<string, Registered>();

sw.addEventListener("install", () => sw.skipWaiting());
sw.addEventListener("activate", (e) => e.waitUntil(sw.clients.claim()));

sw.addEventListener("message", (e) => {
  const { type, id, name, size } = e.data ?? {};
  const port = e.ports[0]; // not e.data.port: ports only arrive in the transfer list
  if (type !== "start" || typeof id !== "string" || typeof name !== "string" || !port) return;
  streams.set(id, { port, name, size: typeof size === "number" ? size : undefined });
  port.postMessage("registered");
});

sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const id = url.origin === sw.location.origin ? DOWNLOAD_PATH.exec(url.pathname)?.[1] : undefined;
  const entry = id ? streams.get(id) : undefined;
  if (!id || !entry) return; // everything else goes to the network untouched
  streams.delete(id);
  e.respondWith(stream(entry));
});

function stream({ port, name, size }: Registered): Response {
  let reply: ((m: { chunk?: ArrayBuffer; done?: true; error?: true }) => void) | undefined;
  port.onmessage = (ev) => reply?.(ev.data);
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      const m = await new Promise<{ chunk?: ArrayBuffer; done?: true; error?: true }>((ok) => {
        reply = ok;
        port.postMessage("pull");
      });
      if (m.error) c.error(new Error("The sender stopped the download."));
      else if (m.done) c.close();
      else if (m.chunk) c.enqueue(new Uint8Array(m.chunk));
    },
    cancel() {
      port.postMessage("cancel");
    },
  });
  const headers = new Headers({
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    "x-content-type-options": "nosniff",
  });
  if (size !== undefined) headers.set("content-length", String(size));
  return new Response(body, { headers });
}

// S2 fixture: page + service worker that streams a pulled-from-page ReadableStream as a download.
export const SW_JS = `
const streams = new Map();
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => {
  if (e.data?.type === "start") { streams.set(e.data.id, { port: e.ports[0], name: e.data.name }); e.ports[0].postMessage("registered"); }
});
self.addEventListener("fetch", (e) => {
  const m = new URL(e.request.url).pathname.match(/^\\/dl\\/(.+)$/);
  const s = m && streams.get(m[1]);
  if (!s) return;
  streams.delete(m[1]);
  let waiter;
  s.port.onmessage = (ev) => waiter?.(ev.data);
  const next = () => new Promise((r) => { waiter = r; s.port.postMessage("pull"); });
  const body = new ReadableStream({
    async pull(c) {
      const msg = await next();
      if (msg.done) c.close();
      else if (msg.error) c.error(new Error("sender aborted"));
      else c.enqueue(msg.chunk);
    },
    cancel() { s.port.postMessage("cancel"); },
  });
  e.respondWith(new Response(body, { headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="' + s.name + '"' } }));
});
`;

/** failAfter: bytes after which the page tells the SW to error the stream (0 = never). */
export const PAGE_HTML = `<!doctype html><title>s2</title><button id=go>go</button><span id=st>idle</span>
<script>
window.run = async (name, failAfter) => {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }));
  const id = crypto.randomUUID();
  const { port1, port2 } = new MessageChannel();
  const registered = new Promise((r) => { port1.onmessage = (ev) => ev.data === "registered" && r(); });
  navigator.serviceWorker.controller.postMessage({ type: "start", id, name }, [port2]);
  await registered;
  const reader = (await fetch("/src.bin")).body.getReader();
  let sent = 0;
  port1.onmessage = async (ev) => {
    if (ev.data !== "pull") return;
    if (failAfter && sent >= failAfter) { port1.postMessage({ error: true }); return; }
    const { done, value } = await reader.read();
    if (done) { port1.postMessage({ done: true }); document.getElementById("st").textContent = "sent " + sent; return; }
    sent += value.byteLength;
    port1.postMessage({ chunk: value }, [value.buffer]);
  };
  // A[download] clicks bypass the SW in Chrome; a hidden iframe navigation is intercepted.
  const f = document.createElement("iframe"); f.hidden = true; f.src = "/dl/" + id; document.body.append(f);
  return id;
};
</script>`;

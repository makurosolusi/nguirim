import { Elysia } from "elysia";

const port = Number(process.env.PORT ?? 8787);
const maxBody = Number(process.env.MAX_BODY ?? 128 * 1024 * 1024);

const app = new Elysia({ serve: { idleTimeout: Number(process.env.IDLE ?? 30), maxRequestBodySize: maxBody } })
  .put(
    "/put",
    async ({ request }) => {
      const t0 = performance.now();
      let bytes = 0, reads = 0, firstReadMs = -1;
      for await (const c of request.body as ReadableStream<Uint8Array>) {
        if (reads === 0) firstReadMs = performance.now() - t0;
        bytes += c.length; reads++;
      }
      return { bytes, reads, firstReadMs, totalMs: performance.now() - t0 };
    },
    { parse: "none" },
  )
  .get("/poll", async ({ query }) => {
    await Bun.sleep(Number(query.s) * 1000);
    return { waited: Number(query.s) };
  })
  .get("/get", ({ query }) => new Response(new Uint8Array(Number(query.n))))
  .get("/who", ({ request, server }) => ({
    peer: server?.requestIP(request),
    cfConnectingIp: request.headers.get("cf-connecting-ip"),
    xff: request.headers.get("x-forwarded-for"),
    cfRay: request.headers.get("cf-ray"),
  }))
  .ws("/ws", {
    open(ws) {
      const h = ws.data.request.headers;
      ws.send(JSON.stringify({ t: "hello", authorization: h.get("authorization"), cfConnectingIp: h.get("cf-connecting-ip"), peer: ws.remoteAddress }));
      (ws as any).total = 0;
    },
    message(ws, msg: any) {
      if (typeof msg === "string") return ws.send(JSON.stringify({ t: "pong", s: msg }));
      const buf = msg instanceof Uint8Array ? msg : new Uint8Array(msg);
      const s = ws as any;
      s.total += buf.length;
      ws.send(JSON.stringify({ t: "ack", offset: s.total }));
    },
  })
  .listen(port);

console.log("listening", app.server?.port);

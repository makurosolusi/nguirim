// S3 throwaway server: WS auth via `Sec-WebSocket-Protocol: nguirim.v1, bearer.<token>` or Authorization header.
export const PROTO = "nguirim.v1";
export const TOKEN = "s3-secret-token";
const BEARER = "bearer.";

/** Token from the offered subprotocols or the Authorization header; undefined if neither. */
export function tokenOf(req: Request): string | undefined {
  const offered = (req.headers.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim());
  const sub = offered.find((p) => p.startsWith(BEARER));
  if (sub) return sub.slice(BEARER.length);
  return req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
}

export const PAGE = `<!doctype html><title>s3</title><script>
window.tryWs = (path, protocols) => new Promise((resolve) => {
  const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + path, protocols);
  ws.onopen = () => ws.send("ping");
  ws.onmessage = (e) => { const r = { open: true, protocol: ws.protocol, echo: e.data }; ws.close(); resolve(r); };
  ws.onerror = () => resolve({ open: false });
});
</script>`;

/**
 * Raw TCP server that completes the WS handshake WITHOUT any Sec-WebSocket-Protocol header
 * (Bun.serve cannot do this: it auto-echoes the first offered protocol).
 */
export function startNoEchoServer() {
  return Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(s, d) {
        const key = d.toString().match(/Sec-WebSocket-Key: (.+)\r\n/i)?.[1] ?? "";
        const accept = new Bun.CryptoHasher("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
        s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      },
    },
  });
}

/** Starts the server. Routes: /ws (echo nguirim.v1 only), /ws-auto (no headers option: Bun default), /ws-wrong (echo other.v9). */
export function startServer(csp?: string) {
  return Bun.serve({
    port: 0,
    fetch(req, server) {
      const path = new URL(req.url).pathname;
      if (path === "/") {
        return new Response(PAGE, { headers: { "content-type": "text/html", ...(csp ? { "content-security-policy": csp } : {}) } });
      }
      if (!["/ws", "/ws-auto", "/ws-wrong"].includes(path)) return new Response("not found", { status: 404 });
      if (tokenOf(req) !== TOKEN) return new Response("unauthorized", { status: 401 });
      const offered = (req.headers.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim());
      // Bun sends no Sec-WebSocket-Protocol response header unless given here; never echo the token.
      // A plain object is required: a Headers instance does not suppress Bun's auto-echo.
      if (path === "/ws" && offered[0] !== "" && !offered.includes(PROTO)) return new Response("bad subprotocol", { status: 400 });
      const headers = path === "/ws" ? (offered.includes(PROTO) ? { "Sec-WebSocket-Protocol": PROTO } : undefined) : path === "/ws-wrong" ? { "Sec-WebSocket-Protocol": "other.v9" } : undefined;
      if (server.upgrade(req, { headers })) return;
      return new Response("upgrade failed", { status: 400 });
    },
    websocket: { message: (ws, m) => ws.send(`echo:${m}`) },
  });
}

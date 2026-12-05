import { ristretto255 } from "@noble/curves/ed25519.js";
import { connect, createServer } from "node:net";
import { parseArgs } from "node:util";

const VERSION = "0.0.0-spike";
const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { v: { type: "boolean", short: "v" }, selftest: { type: "boolean" }, url: { type: "string" }, clip: { type: "boolean" } },
});

async function aesHkdf() {
  const ikm = crypto.getRandomValues(new Uint8Array(32));
  const hk = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode("spike") },
    hk, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("hello"));
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct));
}

async function selftest() {
  const out: Record<string, unknown> = {};
  out.aes = await aesHkdf();
  out.ristretto = ristretto255.Point.BASE.multiply(5n).toHex().slice(0, 16);
  // node:net loopback
  const srv = createServer((s) => s.on("data", (d) => s.end(d)));
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  out.net = await new Promise<string>((res, rej) => {
    const c = connect(port, "127.0.0.1", () => c.write("ping"));
    c.on("data", (d) => { res(d.toString()); c.end(); });
    c.on("error", rej);
  });
  srv.close();
  // Bun.serve http + websocket loopback, fetch + WebSocket clients
  const s = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(req, server) { if (server.upgrade(req)) return; return new Response("http-ok"); },
    websocket: { message(ws, m) { ws.send(m); } },
  });
  out.fetch = await (await fetch(`http://127.0.0.1:${s.port}/`)).text();
  out.ws = await new Promise<string>((res, rej) => {
    const w = new WebSocket(`ws://127.0.0.1:${s.port}/`);
    w.onopen = () => w.send("wsping");
    w.onmessage = (e) => { res(String(e.data)); w.close(); };
    w.onerror = () => rej(new Error("ws error"));
  });
  s.stop(true);
  console.log(JSON.stringify(out));
}

async function clip() {
  for (const bin of ["termux-clipboard-get", "pbpaste"]) {
    try {
      const p = Bun.spawn([bin], { stdout: "pipe", stderr: "pipe" });
      console.log(bin, "exit", await p.exited, JSON.stringify(await new Response(p.stdout).text()));
    } catch (e) {
      console.log(bin, "spawn error:", (e as Error).name, (e as { code?: string }).code, (e as Error).message);
    }
  }
}

async function main() {
  if (values.v) console.log(VERSION);
  else if (values.selftest) await selftest();
  else if (values.clip) await clip();
  else if (values.url) console.log((await fetch(values.url)).status);
  else console.log(`nguirim spike ${VERSION}`, ristretto255.Point.BASE.toHex().slice(0, 8));
}
main();

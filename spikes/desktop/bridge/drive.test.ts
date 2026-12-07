// SPIKE: do not merge into packages/
// Headless JSON-lines driver: bridge(send) <-> bridge(receive), text + file, optional CLI side.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Msg = Record<string, any>;
function spawnBridge(cmd: string[], env: Record<string, string> = {}) {
  const p = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "inherit", env: { ...process.env, ...env } });
  const waiters: ((m: Msg) => boolean)[] = [];
  const log: Msg[] = [];
  (async () => {
    let buf = "";
    for await (const c of p.stdout.pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
      buf += c;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        const m = JSON.parse(line); log.push(m);
        for (const w of [...waiters]) if (w(m)) waiters.splice(waiters.indexOf(w), 1);
      }
    }
  })();
  return {
    log, p,
    send: (m: Msg) => { p.stdin.write(`${JSON.stringify(m)}\n`); p.stdin.flush(); },
    wait: (t: string) => new Promise<Msg>((res, rej) => {
      const hit = log.find((m) => m.t === t); if (hit) return res(hit);
      const to = setTimeout(() => rej(new Error(`timeout waiting ${t}; log=${JSON.stringify(log).slice(0, 400)}`)), 30000);
      waiters.push((m) => (m.t === t || m.t === "error" ? (clearTimeout(to), m.t === t ? res(m) : rej(new Error(m.message)), true) : false));
    }),
  };
}

const bridgeCmd = (process.env.BRIDGE_BIN ?? "").split(" ").filter(Boolean);
const cmd = bridgeCmd.length ? bridgeCmd : ["bun", join(import.meta.dir, "bridge.ts")];
const env = { NGUIRIM_SERVER: "http://127.0.0.1:18080", ...(process.env.NGUIRIM_TRANSPORT ? { NGUIRIM_TRANSPORT: process.env.NGUIRIM_TRANSPORT } : {}) };

async function roundTrip(sendCmd: Msg, check: (r: Msg, dest: string) => void) {
  const dest = mkdtempSync(join(tmpdir(), "spike-dest-"));
  const s = spawnBridge(cmd, env), r = spawnBridge(cmd, env);
  await s.wait("ready"); await r.wait("ready");
  s.send(sendCmd);
  const { code } = await s.wait("code");
  r.send({ t: "receive", code, dest });
  const offer = await r.wait("offer");
  r.send({ t: "accept" });
  const done = await r.wait("done"); await s.wait("done");
  check(done, dest);
  return { offer: offer.offer, via: done.via, events: r.log.filter((m) => m.t === "event").length };
}

const text = await roundTrip({ t: "send", text: "halo dari bridge" }, (d) => { if (d.text !== "halo dari bridge") throw new Error("text mismatch"); });
console.log("TEXT OK", JSON.stringify(text));

const src = join(mkdtempSync(join(tmpdir(), "spike-src-")), "big.bin");
writeFileSync(src, crypto.getRandomValues(new Uint8Array(32 * 1024 * 1024)));
const want = createHash("sha256").update(readFileSync(src)).digest("hex");
const file = await roundTrip({ t: "send", paths: [src] }, (d, dest) => {
  const got = createHash("sha256").update(readFileSync(join(dest, "big.bin"))).digest("hex");
  if (got !== want) throw new Error(`sha mismatch ${got} vs ${want}`);
});
console.log("FILE OK sha256", want.slice(0, 16), JSON.stringify(file));
process.exit(0);

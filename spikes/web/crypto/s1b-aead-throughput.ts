// S1b: AES-256-GCM WebCrypto vs node:crypto in Bun, plus sha256 noble vs node. 512 MiB in 64 KiB records (RECORD_SIZE).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { sha256 } from "@noble/hashes/sha2.js";
const REC = 64 * 1024, TAG = 16, TOTAL = 512 * 1024 * 1024, N = TOTAL / REC;
const key = randomBytes(32), aad = randomBytes(32);
const plain = new Uint8Array(randomBytes(REC));
const nonce = (i: number) => { const n = new Uint8Array(12); new DataView(n.buffer).setUint32(8, i); return n; };
const mbs = (ms: number) => (TOTAL / 1048576 / (ms / 1000)).toFixed(0);
const time = async (f: () => Promise<void> | void) => { const t = performance.now(); await f(); return performance.now() - t; };

const sealed: Uint8Array[] = []; // keep a 64-record window (4 MiB) of node-sealed frames for decrypt
const nodeEnc = () => { for (let i = 0; i < N; i++) {
  const c = createCipheriv("aes-256-gcm", key, nonce(i)); c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  if (i < 64) sealed.push(new Uint8Array(ct)); } };
const nodeDec = () => { for (let i = 0; i < N; i++) {
  const f = sealed[i % 64]!; const d = createDecipheriv("aes-256-gcm", key, nonce(i % 64)); d.setAAD(aad);
  d.setAuthTag(f.subarray(REC)); d.update(f.subarray(0, REC)); d.final(); } };
const ck = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
const wcSealed: Uint8Array[] = [];
const wcEnc = async () => { for (let i = 0; i < N; i++) {
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce(i), additionalData: aad }, ck, plain));
  if (i < 64) wcSealed.push(ct); } };
const wcDec = async () => { for (let i = 0; i < N; i++)
  await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce(i % 64), additionalData: aad }, ck, wcSealed[i % 64]!); };

// interop sanity: node-sealed record opens in WebCrypto
await nodeEnc();
await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce(0), additionalData: aad }, ck, sealed[0]!);
await wcEnc();

const r: Record<string, number> = {};
for (const [name, f] of [["node enc", nodeEnc], ["node dec", nodeDec], ["webcrypto enc", wcEnc], ["webcrypto dec", wcDec]] as const) {
  await f(); // warm-up pass is a full run; keep the second
  r[name] = await time(f);
  console.log(`${name.padEnd(14)} ${mbs(r[name])} MB/s (MiB/s)`);
}
const slow = (a: string, b: string) => ((r[a]! / r[b]! - 1) * 100).toFixed(1);
console.log(`webcrypto vs node: enc ${slow("webcrypto enc", "node enc")}% time, dec ${slow("webcrypto dec", "node dec")}% time`);

const buf = new Uint8Array(randomBytes(REC));
const hn = await time(() => { const h = createHash("sha256"); for (let i = 0; i < N; i++) h.update(buf); h.digest(); });
const hb = await time(() => { const h = sha256.create(); for (let i = 0; i < N; i++) h.update(buf); h.digest(); });
console.log(`sha256 node ${mbs(hn)} MiB/s, noble ${mbs(hb)} MiB/s`);

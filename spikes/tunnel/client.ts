// usage: bun client.ts <baseUrl> <test> [args]   tests: put, poll, ws, idle, who, up, down
const [base, test, a1, a2] = process.argv.slice(2);
const MiB = 1 << 20;
const wsBase = base.replace(/^http/, "ws");
const mbps = (bytes: number, ms: number) => ((bytes / MiB) / (ms / 1000)).toFixed(2) + " MiB/s";
const buf = (n: number) => new Uint8Array(n).fill(0x61);

async function put(mib: number) {
  const t = performance.now();
  try {
    const r = await fetch(`${base}/put`, { method: "PUT", body: buf(mib * MiB) });
    console.log(`PUT ${mib}MiB ->`, r.status, (await r.text()).slice(0, 200), `client ${(performance.now() - t).toFixed(0)}ms`);
  } catch (e) { console.log(`PUT ${mib}MiB threw`, String(e)); }
}

async function poll(s: number) {
  const t = performance.now();
  try {
    const r = await fetch(`${base}/poll?s=${s}`);
    console.log(`poll ${s}s ->`, r.status, (await r.text()).slice(0, 100), `${((performance.now() - t) / 1000).toFixed(1)}s`);
  } catch (e) { console.log(`poll ${s}s threw`, String(e), `${((performance.now() - t) / 1000).toFixed(1)}s`); }
}

function openWs(headers?: Record<string, string>) {
  return new Promise<{ ws: WebSocket; hello: any }>((res, rej) => {
    // Bun-specific 2nd arg with headers
    const ws = new (WebSocket as any)(`${wsBase}/ws`, headers ? { headers } : undefined) as WebSocket;
    ws.binaryType = "arraybuffer";
    ws.addEventListener("error", (e) => rej(new Error("ws error " + ((e as any).message ?? ""))));
    ws.addEventListener("message", (m) => res({ ws, hello: JSON.parse(m.data as string) }), { once: true });
  });
}

async function wsTest(frameMiB: number, totalMiB: number) {
  const { ws, hello } = await openWs({ Authorization: "Bearer x" });
  console.log("ws hello", JSON.stringify(hello));
  const frame = buf(frameMiB * MiB);
  const n = Math.ceil(totalMiB / frameMiB);
  let acked = 0, ackLat: number[] = [];
  const sentAt: number[] = [];
  const done = new Promise<void>((r) => ws.addEventListener("message", (m) => {
    const a = JSON.parse(m.data as string);
    if (a.t === "ack") { acked++; ackLat.push(performance.now() - sentAt[acked - 1]); if (acked === n) r(); }
  }));
  const t = performance.now();
  for (let i = 0; i < n; i++) { sentAt.push(performance.now()); ws.send(frame); }
  await Promise.race([done, Bun.sleep(120_000)]);
  const ms = performance.now() - t;
  ackLat.sort((x, y) => x - y);
  console.log(`ws frame=${frameMiB}MiB total=${n * frameMiB}MiB acks=${acked}/${n} ${ms.toFixed(0)}ms ${mbps(n * frameMiB * MiB, ms)} (all-at-once send) ack-latency median ${ackLat[ackLat.length >> 1]?.toFixed(0)}ms`);
  // windowed: <= 8 MiB unacked, as in plan
  const win = Math.max(1, Math.floor(8 / frameMiB));
  let sent = 0; acked = 0;
  const t2 = performance.now();
  await new Promise<void>((r) => {
    const h = (m: MessageEvent) => { if (JSON.parse(m.data as string).t !== "ack") return; acked++; if (sent < n) { ws.send(frame); sent++; } if (acked === n) { ws.removeEventListener("message", h); r(); } };
    ws.addEventListener("message", h);
    for (; sent < Math.min(win, n); sent++) ws.send(frame);
  });
  const ms2 = performance.now() - t2;
  console.log(`ws windowed(8MiB) frame=${frameMiB}MiB total=${n * frameMiB}MiB ${ms2.toFixed(0)}ms ${mbps(n * frameMiB * MiB, ms2)}`);
  ws.close();
}

async function idle(minutes: number) {
  const { ws } = await openWs({ Authorization: "Bearer x" });
  const t0 = Date.now();
  let pongs = 0;
  ws.addEventListener("message", () => pongs++);
  ws.addEventListener("close", (e) => { console.log(`idle: CLOSED after ${((Date.now() - t0) / 1000).toFixed(0)}s code=${e.code} pongs=${pongs}`); process.exit(0); });
  const iv = setInterval(() => ws.send("ping"), 20_000);
  await Bun.sleep(minutes * 60_000);
  clearInterval(iv);
  console.log(`idle: SURVIVED ${minutes}min, pongs=${pongs}, state=${ws.readyState}`);
  ws.close();
}

async function who() {
  console.log("who", await (await fetch(`${base}/who`)).text());
  const { ws, hello } = await openWs({ Authorization: "Bearer x" });
  console.log("ws auth header seen by server:", JSON.stringify(hello));
  ws.close();
  try { const { ws: w2, hello: h2 } = await openWs(); console.log("ws w/o headers hello", JSON.stringify(h2)); w2.close(); } catch (e) { console.log(String(e)); }
}

async function up(totalMiB: number, chunkMiB: number) {
  const n = totalMiB / chunkMiB, c = buf(chunkMiB * MiB);
  const t = performance.now();
  for (let i = 0; i < n; i++) { const r = await fetch(`${base}/put`, { method: "PUT", body: c }); await r.text(); if (!r.ok) { console.log("fail", r.status); return; } }
  const ms = performance.now() - t;
  console.log(`HTTP up ${totalMiB}MiB in ${chunkMiB}MiB chunks sequential: ${ms.toFixed(0)}ms ${mbps(totalMiB * MiB, ms)}`);
}

async function down(totalMiB: number, chunkMiB: number) {
  const n = totalMiB / chunkMiB;
  const t = performance.now();
  for (let i = 0; i < n; i++) { const r = await fetch(`${base}/get?n=${chunkMiB * MiB}`); const b = await r.arrayBuffer(); if (b.byteLength !== chunkMiB * MiB) { console.log("short", b.byteLength); return; } }
  const ms = performance.now() - t;
  console.log(`HTTP down ${totalMiB}MiB in ${chunkMiB}MiB chunks sequential: ${ms.toFixed(0)}ms ${mbps(totalMiB * MiB, ms)}`);
}

const x = Number(a1), y = Number(a2);
if (test === "put") await put(x);
else if (test === "poll") await poll(x);
else if (test === "ws") await wsTest(x, y);
else if (test === "idle") await idle(x);
else if (test === "who") await who();
else if (test === "up") await up(x, y);
else if (test === "down") await down(x, y);
process.exit(0); // drop the pending timeout timers

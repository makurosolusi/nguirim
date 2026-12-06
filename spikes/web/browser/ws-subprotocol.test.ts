// S3: WS subprotocol auth in Chrome, old header-only client, cloudflared quick tunnel, CSP connect-src 'self'.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Browser, chromeAvailable } from "./browser.harness.ts";
import { PROTO, TOKEN, startNoEchoServer, startServer } from "./ws-subprotocol.fixture.ts";

const SUB = JSON.stringify([PROTO, `bearer.${TOKEN}`]);

/** Old-style CLI client: Bun WebSocket with an Authorization header and no subprotocols. */
function headerClient(url: string): Promise<{ open: boolean; protocol: string; echo?: string }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${TOKEN}` } } as any);
    ws.onopen = () => ws.send("ping");
    ws.onmessage = (e) => { const r = { open: true, protocol: ws.protocol, echo: String(e.data) }; ws.close(); resolve(r); };
    ws.onerror = () => resolve({ open: false, protocol: "" });
  });
}

describe.skipIf(!chromeAvailable)("S3 ws subprotocol", () => {
  const server = startServer("default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'");
  const base = `http://localhost:${server.port}`;
  let browser: Browser;
  beforeAll(async () => { browser = await Browser.launch(); });
  afterAll(async () => { await browser?.close(); server.stop(true); });

  test("Chrome: protocols [nguirim.v1, bearer.x] connects, protocol === nguirim.v1; CSP self ok", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    const r = await page.eval(`window.tryWs("/ws", ${SUB})`);
    expect(r).toEqual({ open: true, protocol: PROTO, echo: "echo:ping" });
    expect(await page.cspViolations()).toEqual([]);
    expect(page.consoleErrors).toEqual([]);
  });

  test("CSP control: a different origin is blocked by connect-src 'self'", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    const r = await page.eval(`new Promise((ok) => { const w = new WebSocket("ws://127.0.0.1:${server.port}/ws", ${SUB}); w.onopen = () => ok("open"); w.onerror = () => ok("blocked"); })`);
    expect(r).toBe("blocked");
    expect((await page.cspViolations()).length).toBe(1);
  });

  test("Chrome fails when offered protocols get no echo / a different echo", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    expect(await page.eval(`window.tryWs("/ws-wrong", ${SUB})`)).toEqual({ open: false });
    const noEcho = startNoEchoServer();
    const plain = startServer(); // no CSP, so only the handshake can fail
    try {
      await page.goto(`http://localhost:${plain.port}/`);
      const r = await page.eval(`new Promise((ok) => { const w = new WebSocket("ws://127.0.0.1:${noEcho.port}/", ${SUB}); w.onopen = () => ok("open"); w.onerror = () => ok("failed"); })`);
      expect(r).toBe("failed");
    } finally { noEcho.stop(true); plain.stop(true); }
    console.log("S3 chrome handshake errors:", page.consoleErrors);
  });

  test("Bun auto-echoes the FIRST offered protocol when no header is set (token leak if listed first)", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    const first = await page.eval(`window.tryWs("/ws-auto", ${JSON.stringify([PROTO, `bearer.${TOKEN}`])})`);
    const tokenFirst = await page.eval(`window.tryWs("/ws-auto", ${JSON.stringify([`bearer.${TOKEN}`, PROTO])})`);
    expect(first.protocol).toBe(PROTO);
    expect(tokenFirst.protocol).toBe(`bearer.${TOKEN}`); // the hazard
    // with the explicit header the order does not matter and the token is never echoed
    const safe = await page.eval(`window.tryWs("/ws", ${JSON.stringify([`bearer.${TOKEN}`, PROTO])})`);
    expect(safe.protocol).toBe(PROTO);
  });

  test("only bearer.* offered (no nguirim.v1) is rejected before upgrade", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    expect(await page.eval(`window.tryWs("/ws", ["bearer.${TOKEN}"])`)).toEqual({ open: false });
  });

  test("Chrome without a token is refused; wrong token refused", async () => {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    expect(await page.eval(`window.tryWs("/ws", ["${PROTO}"])`)).toEqual({ open: false });
    expect(await page.eval(`window.tryWs("/ws", ["${PROTO}", "bearer.wrong"])`)).toEqual({ open: false });
  });

  test("old header-only Bun client still connects; no protocol echoed", async () => {
    expect(await headerClient(`ws://localhost:${server.port}/ws`)).toEqual({ open: true, protocol: "", echo: "echo:ping" });
  });

  test.skipIf(!Bun.which("cloudflared"))("via cloudflared quick tunnel (wss)", async () => {
    const proc = Bun.spawn(["cloudflared", "tunnel", "--no-autoupdate", "--url", `http://localhost:${server.port}`], { stdout: "ignore", stderr: "pipe" });
    try {
      let url: string | undefined;
      const dec = new TextDecoder();
      const deadline = Date.now() + 60_000;
      const reader = proc.stderr.getReader();
      let buf = "";
      while (!url && Date.now() < deadline) {
        const { value, done } = await Promise.race([reader.read(), Bun.sleep(deadline - Date.now()).then(() => ({ value: undefined, done: true }))]);
        if (done) break;
        buf += dec.decode(value);
        url = buf.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
      }
      if (!url) { console.log("S3 tunnel: did not come up within 60 s; recorded as not verified"); return; }
      await Bun.sleep(3000); // DNS/edge propagation
      const page = await browser.newPage();
      let r: any;
      for (let i = 0; i < 10; i++) {
        await page.goto(`${url}/`).catch(() => {});
        r = await page.eval(`window.tryWs?.("/ws", ${SUB})`).catch(() => undefined);
        if (r?.open) break;
        await Bun.sleep(3000);
      }
      console.log("S3 tunnel chrome:", JSON.stringify(r), "csp:", JSON.stringify(await page.cspViolations().catch(() => null)));
      expect(r).toEqual({ open: true, protocol: PROTO, echo: "echo:ping" });
      const old = await headerClient(`${url.replace("https", "wss")}/ws`);
      console.log("S3 tunnel old client:", JSON.stringify(old));
      expect(old).toEqual({ open: true, protocol: "", echo: "echo:ping" });
    } finally {
      proc.kill();
      await proc.exited;
    }
  }, 110_000);
});

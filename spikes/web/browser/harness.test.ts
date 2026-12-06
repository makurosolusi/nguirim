// S0: CDP harness proof. Skipped when Chrome is absent.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { Browser, chromeAvailable } from "./browser.harness.ts";

const html = `<!doctype html><title>s0</title><input id=in><button id=b onclick="document.getElementById('out').textContent='clicked:'+document.getElementById('in').value">go</button>
<span id=out></span><a id=dl href="/file.txt" download="hello.txt">dl</a>`;

describe.skipIf(!chromeAvailable)("S0 CDP harness", () => {
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const p = new URL(req.url).pathname;
        if (p === "/file.txt") return new Response("hello world", { headers: { "content-disposition": 'attachment; filename="hello.txt"' } });
        return new Response(html, { headers: { "content-type": "text/html" } });
      },
    });
  });
  afterAll(async () => { await browser?.close(); server.stop(true); });

  test("launch, load, type, click, read DOM, download, close in < 30 s", async () => {
    const t0 = performance.now();
    browser = await Browser.launch();
    const page = await browser.newPage();
    await page.goto(`http://localhost:${server.port}/`);
    await page.type("#in", "abc");
    await page.click("#b");
    await page.waitFor(`document.getElementById("out").textContent !== ""`);
    expect(await page.text("#out")).toBe("clicked:abc");
    await page.click("#dl");
    const d = await browser.waitDownload();
    expect(d.state).toBe("completed");
    expect(await Bun.file(`${browser.downloadDir}/hello.txt`).text()).toBe("hello world");
    expect(page.requestsMatching(/\/v1\//)).toEqual([]);
    expect(page.consoleErrors).toEqual([]);
    expect(await page.cspViolations()).toEqual([]);
    const dirs = [browser.downloadDir];
    await browser.close();
    expect(dirs.every((p) => !existsSync(p))).toBe(true);
    const ms = performance.now() - t0;
    console.log(`S0 total ${Math.round(ms)} ms`);
    expect(ms).toBeLessThan(30_000);
  }, 40_000);
});

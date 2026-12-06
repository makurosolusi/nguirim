// S2: Service Worker stream download in Chrome: 300 MB hash check, mid-stream error, memory, save picker.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Browser, chromeAvailable } from "./browser.harness.ts";
import { PAGE_HTML, SW_JS } from "./sw-stream.fixture.ts";

const SIZE = 300 * 1024 * 1024;
const FAIL_AFTER = 50 * 1024 * 1024;

/** Sum of RSS (MB) over a process and all its descendants. */
async function treeRssMb(root: number): Promise<number> {
  const out = await Bun.$`ps -axo pid=,ppid=,rss=`.text();
  const rows = out.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const ids = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of rows) if (ids.has(ppid!) && !ids.has(pid!)) { ids.add(pid!); grew = true; }
  }
  return rows.filter(([pid]) => ids.has(pid!)).reduce((s, r) => s + r[2]!, 0) / 1024;
}

describe.skipIf(!chromeAvailable)("S2 SW stream download", () => {
  const dir = mkdtempSync(join(tmpdir(), "nguirim-s2-"));
  const src = join(dir, "src.bin");
  let server: ReturnType<typeof Bun.serve>;
  let browser: Browser;
  let expectedHash = "";

  beforeAll(() => {
    const block = new Uint8Array(1024 * 1024);
    const hasher = new Bun.CryptoHasher("sha256");
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < SIZE / block.length; i++) {
      crypto.getRandomValues(block.subarray(0, 65536)); // cheap non-constant data; rest repeats
      block[65536 + (i % 1000)] = i & 255;
      hasher.update(block);
      chunks.push(block.slice());
    }
    writeFileSync(src, Buffer.concat(chunks));
    expectedHash = hasher.digest("hex");
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const p = new URL(req.url).pathname;
        if (p === "/sw.js") return new Response(SW_JS, { headers: { "content-type": "text/javascript" } });
        if (p === "/src.bin") return new Response(Bun.file(src));
        return new Response(PAGE_HTML, { headers: { "content-type": "text/html" } });
      },
    });
  }, 60_000);
  afterAll(async () => { await browser?.close(); server?.stop(true); rmSync(dir, { recursive: true, force: true }); });

  test("300 MB streams intact, flat memory; mid-stream error leaves no complete file", async () => {
    browser = await Browser.launch();
    const page = await browser.newPage();
    await page.goto(`http://localhost:${server.port}/`);
    console.log("S2 showSaveFilePicker in headless:", await page.eval(`typeof window.showSaveFilePicker`));

    const baseline = await treeRssMb(browser.pid);
    let peak = baseline;
    const t0 = performance.now();
    const sampler = setInterval(async () => { peak = Math.max(peak, await treeRssMb(browser.pid)); }, 200);
    await page.eval(`window.run("ok.bin", 0)`);
    const done = await browser.waitDownload(100_000);
    clearInterval(sampler);
    const secs = (performance.now() - t0) / 1000;
    expect(done.state).toBe("completed");
    const file = join(browser.downloadDir, "ok.bin");
    expect(statSync(file).size).toBe(SIZE);
    const h = new Bun.CryptoHasher("sha256");
    h.update(await Bun.file(file).arrayBuffer());
    expect(h.digest("hex")).toBe(expectedHash);
    console.log(`S2 300MB ok: ${secs.toFixed(1)} s, RSS baseline ${baseline.toFixed(0)} MB peak ${peak.toFixed(0)} MB`);
    expect(peak - baseline).toBeLessThan(SIZE / 1024 / 1024 / 2); // well under the file size

    // mid-stream controller.error()
    browser.downloads.length = 0;
    rmSync(file);
    await page.eval(`window.run("bad.bin", ${FAIL_AFTER})`);
    const failed = await browser.waitDownload(60_000);
    await Bun.sleep(500);
    console.log("S2 error download:", JSON.stringify(failed), "files:", readdirSync(browser.downloadDir));
    expect(failed.state).toBe("canceled"); // CDP reports interrupted downloads as canceled
    expect(readdirSync(browser.downloadDir).filter((f) => f === "bad.bin")).toEqual([]);
  }, 120_000);
});

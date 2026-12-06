// e2e: tier b (Service Worker stream) under the real /app/ CSP, including the hidden iframe.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Browser, chromeAvailable } from "./browser.harness.ts";
import { APP_CSP, buildWeb, serveDist, web } from "./dist.server.ts";

const SIZE = 4 * 1024 * 1024;
const CHUNK = 256 * 1024;
const TEST_SCRIPT = "/app/test-download.js";

let server: ReturnType<typeof serveDist>;
let browser: Browser | undefined;

beforeAll(async () => {
  await buildWeb();
  // Exposes openDownload with the picker hidden, so tier b is the one under test.
  const entry = join(import.meta.dir, "sw-download.page.ts");
  const out = await Bun.build({ entrypoints: [entry], target: "browser" });
  if (!out.success) throw new Error(`test page build failed: ${out.logs.join("; ")}`);
  // serviceWorker.register() needs a TrustedScriptURL when Trusted Types are required, and
  // `trusted-types 'none'` allows no policy, so the plan's CSP cannot register the SW at all.
  // This test uses the proposed fix: one named policy (`nguirim-sw`) instead of 'none'.
  const csp = APP_CSP.replace("trusted-types 'none'", "trusted-types nguirim-sw");
  server = serveDist({ [TEST_SCRIPT]: (await out.outputs[0]?.text()) ?? "" }, csp);
}, 60_000);
afterAll(async () => {
  await browser?.close();
  server?.stop(true);
});

async function openPage(b: Browser) {
  const page = await b.newPage();
  await page.goto(`http://localhost:${server.port}/app/`);
  await page.eval(`import(${JSON.stringify(TEST_SCRIPT)}).then(() => window.__ready())`);
  return page;
}

test.skipIf(!chromeAvailable)(
  "SW tier saves a file intact under the CSP; abort mid-stream ends canceled with no file",
  async () => {
    expect(existsSync(join(web, "dist", "app", "sw.js"))).toBe(true);
    browser = await Browser.launch();
    const page = await openPage(browser);

    const expected = await page.eval<string>(
      `window.__download("ok.bin", ${SIZE}, ${CHUNK}, false)`,
    );
    const done = await browser.waitDownload(30_000);
    expect(done.state).toBe("completed");
    const saved = new Uint8Array(readFileSync(join(browser.downloadDir, "ok.bin")));
    expect(saved.length).toBe(SIZE);
    expect(new Bun.CryptoHasher("sha256").update(saved).digest("hex")).toBe(expected);
    expect(await page.cspViolations()).toEqual([]);

    browser.downloads.length = 0;
    await page.eval(`window.__download("bad.bin", ${SIZE}, ${CHUNK}, true)`);
    const failed = await browser.waitDownload(30_000);
    expect(failed.state).toBe("canceled");
    await Bun.sleep(300);
    expect(readdirSync(browser.downloadDir).filter((f) => f.startsWith("bad"))).toEqual([]);
    expect(await page.cspViolations()).toEqual([]);
  },
  60_000,
);

// Smoke e2e: the built /app/ loads in Chrome under the plan's CSP with no console errors or violations.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { Browser, chromeAvailable } from "./browser.harness.ts";
import { buildWeb, serveDist } from "./dist.server.ts";

let server: ReturnType<typeof serveDist>;
let browser: Browser | undefined;

beforeAll(async () => {
  await buildWeb();
  server = serveDist();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  server?.stop(true);
});

test.skipIf(!chromeAvailable)(
  "app page loads with zero console errors and zero CSP violations",
  async () => {
    browser = await Browser.launch();
    const page = await browser.newPage();
    await page.goto(`http://localhost:${server.port}/app/`);
    await page.waitFor(`document.querySelectorAll("[data-view]:not([hidden])").length === 1`);
    expect(await page.text("[data-view]:not([hidden]) h2")).toBe("Send");
    expect(await page.cspViolations()).toEqual([]);
    expect(page.consoleErrors).toEqual([]);
    expect(page.requestsMatching(/\/v1\//)).toEqual([]);
    // The landing page loads nothing from the app.
    page.requests.length = 0;
    await page.goto(`http://localhost:${server.port}/`);
    expect(page.requestsMatching(/\/app\//)).toEqual([]);
    expect(page.consoleErrors).toEqual([]);
  },
  30_000,
);

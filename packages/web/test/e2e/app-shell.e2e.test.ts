// Smoke e2e: the built /app/ loads in Chrome under the plan's CSP with no console errors or violations.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { Browser, chromeAvailable } from "./browser.harness.ts";

const web = join(import.meta.dir, "..", "..");
const dist = join(web, "dist");
/** The /app/ CSP from PLAN/web-client-plan.md section 2. */
const APP_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

/** Serve dist/ the way the relay will: /app redirect, index.html for directories, CSP on /app/. */
function serveDist(): ReturnType<typeof Bun.serve> {
  return Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/app") return Response.redirect(new URL("/app/", req.url), 301);
      let file = join(dist, path);
      if (!file.startsWith(dist)) return new Response("Not found", { status: 404 });
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) return new Response("Not found", { status: 404 });
      const headers: Record<string, string> = { "x-content-type-options": "nosniff" };
      if (path.startsWith("/app/")) {
        headers["content-security-policy"] = APP_CSP;
        headers["cross-origin-opener-policy"] = "same-origin";
      }
      return new Response(Bun.file(file), { headers });
    },
  });
}

let server: ReturnType<typeof serveDist>;
let browser: Browser | undefined;

beforeAll(async () => {
  const build = Bun.spawn(["bun", "build.ts"], { cwd: web, stdout: "ignore", stderr: "pipe" });
  if ((await build.exited) !== 0) {
    throw new Error(`web build failed: ${await new Response(build.stderr).text()}`);
  }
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

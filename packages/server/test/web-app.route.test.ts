import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app.route.ts";
import { loadConfig } from "../src/server.config.ts";
import { embeddedAssets } from "../src/web.route.ts";

const file = (name: string, body: string, type: string) =>
  Object.assign(new Blob([body], { type }), { name });

const assets = embeddedAssets(
  [
    file("web/index.html", "landing", "text/html"),
    file("web/app/index.html", "app", "text/html"),
    file("web/app/sw.js", "sw", "text/javascript"),
    file("web/app/assets/main-abc123.js", "js", "text/javascript"),
    file("web/app/dl/x", "must not be served", "text/plain"),
  ],
  "web",
);
const { app } = createApp({ config: loadConfig({}), assets: (p) => assets.get(p) });
const get = (path: string) => app.handle(new Request(`http://localhost${path}`));

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types nguirim-sw";

describe("web app at /app/", () => {
  test("GET /app redirects to /app/ with 308, no-cache, query kept", async () => {
    const res = await get("/app");
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("/app/");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect((await get("/app?x=1")).headers.get("location")).toBe("/app/?x=1");
  });

  test("a..b.js is served, a .. segment is not", async () => {
    const own = embeddedAssets([file("web/app/a..b.js", "ok", "text/javascript")], "web");
    const { app: a } = createApp({ config: loadConfig({}), assets: (p) => own.get(p) });
    expect((await a.handle(new Request("http://localhost/app/a..b.js"))).status).toBe(200);
    expect((await a.handle(new Request("http://localhost/app/../a..b.js"))).status).toBe(404);
  });

  test("/app/ serves the embedded index with CSP, COOP and page headers", async () => {
    const res = await get("/app/");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("app");
    expect(res.headers.get("content-security-policy")).toBe(CSP);
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-cache");
  });

  test("hashed assets are immutable, sw.js is no-cache", async () => {
    const js = await get("/app/assets/main-abc123.js");
    expect(js.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(js.headers.get("content-security-policy")).toBe(CSP);
    const sw = await get("/app/sw.js");
    expect(await sw.text()).toBe("sw");
    expect(sw.headers.get("cache-control")).toBe("no-cache");
  });

  test("/app/dl/* is never served", async () => {
    expect((await get("/app/dl/x")).status).toBe(404);
  });

  test("landing keeps no CSP but gets the common headers; /v1 stays no-store", async () => {
    const res = await get("/");
    expect(res.headers.get("content-security-policy")).toBeNull();
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect((await get("/v1/rooms/zzz/mailbox")).headers.get("cache-control")).toBe("no-store");
    expect((await get("/v1/stats")).headers.get("cache-control")).toBe("public, max-age=15");
  });

  test("only / counts a landing view", async () => {
    const made = createApp({ config: loadConfig({}), assets: (p) => assets.get(p) });
    const views = () => made.stats.snapshot(0).pageViews.total;
    await made.app.handle(new Request("http://localhost/app/"));
    expect(views()).toBe(0);
    await made.app.handle(new Request("http://localhost/"));
    expect(views()).toBe(1);
  });
});

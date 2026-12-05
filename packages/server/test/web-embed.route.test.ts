import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app.route.ts";
import { loadConfig } from "../src/server.config.ts";
import { embeddedAssets } from "../src/web.route.ts";

const embedded = (name: string, body: string, type: string) =>
  Object.assign(new Blob([body], { type }), { name });

describe("embedded landing assets", () => {
  const files = [
    embedded("web/index.html", "<h1>hi</h1>", "text/html"),
    embedded("web/assets/site.css", "body{}", "text/css"),
    embedded("other/secret.txt", "no", "text/plain"),
    new Blob(["nameless"]),
  ];
  const assets = embeddedAssets(files, "web");

  test("strips the embed dir and ignores files outside it", () => {
    expect([...assets.keys()].sort()).toEqual(["assets/site.css", "index.html"]);
  });

  test("serves / and nested assets through the app", async () => {
    const { app } = createApp({ config: loadConfig({}), assets: (p) => assets.get(p) });
    const index = await app.handle(new Request("http://localhost/"));
    expect(index.status).toBe(200);
    expect(await index.text()).toBe("<h1>hi</h1>");
    const css = await app.handle(new Request("http://localhost/assets/site.css"));
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect((await app.handle(new Request("http://localhost/secret.txt"))).status).toBe(404);
  });
});

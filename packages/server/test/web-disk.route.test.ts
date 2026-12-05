import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diskAssets } from "../src/web.route.ts";

test("diskAssets maps built files to site paths", async () => {
  const dir = mkdtempSync(join(tmpdir(), "web-dist-"));
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), "<p>hi</p>");
  writeFileSync(join(dir, "assets", "a.css"), "body{}");
  const assets = diskAssets(dir);
  expect([...assets.keys()].sort()).toEqual(["assets/a.css", "index.html"]);
  expect(await assets.get("index.html")?.text()).toBe("<p>hi</p>");
});

test("diskAssets is empty when the dist dir is missing", () => {
  expect(diskAssets(join(tmpdir(), "nguirim-no-such-dist")).size).toBe(0);
});

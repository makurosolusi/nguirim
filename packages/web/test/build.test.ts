import { beforeAll, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { INSTALL_COMMAND } from "../src/site.ts";

const web = join(import.meta.dir, "..");
const dist = join(web, "dist");
const MAX_JS_GZIP = 100 * 1024;
const MAX_DIST = 200 * 1024;

const files = () => [...new Bun.Glob("**/*").scanSync({ cwd: dist })];

beforeAll(async () => {
  const proc = Bun.spawn(["bun", "build.ts"], { cwd: web, stdout: "pipe", stderr: "pipe" });
  expect(await proc.exited).toBe(0);
}, 60_000);

test("index.html is prerendered with install command and the four sections", () => {
  const html = readFileSync(join(dist, "index.html"), "utf8");
  expect(html).toContain(INSTALL_COMMAND);
  for (const h of ["nguirim</h1>", ">Install</h2>", ">How it works</h2>", ">Security</h2>"]) {
    expect(html).toContain(h);
  }
  expect(html).toContain("sapi-jambu-kuda");
  expect(html).not.toMatch(/<script[^>]*\ssrc=/);
});

test("JS stays within budget (gzip) and dist is small", () => {
  const all = files();
  const js = all
    .filter((f) => f.endsWith(".js"))
    .reduce((n, f) => n + Bun.gzipSync(new Uint8Array(readFileSync(join(dist, f)))).length, 0);
  expect(js).toBeLessThanOrEqual(MAX_JS_GZIP);
  const total = all.reduce((n, f) => n + statSync(join(dist, f)).size, 0);
  expect(total).toBeLessThanOrEqual(MAX_DIST);
});

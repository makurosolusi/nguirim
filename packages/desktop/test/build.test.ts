import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
/** Budget from PLAN §6 T4. */
const MAX_JS_GZIP = 80 * 1024;
let html = "";
const files = () => [...new Bun.Glob("**/*").scanSync({ cwd: dist })];
const gz = (f: string) => Bun.gzipSync(new Uint8Array(readFileSync(join(dist, f)))).length;

beforeAll(async () => {
  const proc = Bun.spawn(["bun", "build.ts"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  expect(await proc.exited).toBe(0);
  html = readFileSync(join(dist, "index.html"), "utf8");
}, 60_000);

test("one same-origin script and one stylesheet, nothing inline", () => {
  const scripts = html.match(/<script[^>]*>/g) ?? [];
  expect(scripts).toHaveLength(1);
  expect(scripts[0]).toMatch(/type="module"[^>]*src="\/assets\/[\w-]+\.js"/);
  expect(html).not.toMatch(/<script[^>]*>[^<]+<\/script>/);
  expect(html).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
  expect(files().filter((f) => f.endsWith(".js"))).toHaveLength(1);
  expect(files().filter((f) => f.endsWith(".css"))).toHaveLength(1);
});

test("JS within 80 KB gzip and without core's crypto", () => {
  const js = files().find((f) => f.endsWith(".js")) ?? "";
  expect(gz(js)).toBeLessThanOrEqual(MAX_JS_GZIP);
  expect(readFileSync(join(dist, js), "utf8")).not.toContain("weierstrass");
});

test("the stylesheet carries the web design system and the desktop pieces", () => {
  const css = readFileSync(join(dist, files().find((f) => f.endsWith(".css")) ?? ""), "utf8");
  // Web component classes and a utility used only in web markup the desktop reuses.
  for (const cls of [
    ".btn-default",
    ".tabs-trigger",
    ".steps",
    ".live-dot",
    ".switch",
    ".probe-dot",
  ])
    expect(css, cls).toContain(cls);
  expect(css).toContain("sm\\:text-3xl"); // only in web's SendScreens: proves @source reaches it
  expect(css).toContain("prefers-color-scheme:dark");
});

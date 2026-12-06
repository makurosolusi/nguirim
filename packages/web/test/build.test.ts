import { beforeAll, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FIGURES } from "../src/scripts/stats.ts";
import {
  DEFAULT_RELAY,
  EXAMPLE_CODE,
  EXAMPLE_RELAY,
  INSTALL_COMMAND,
  REPO_URL,
} from "../src/site.ts";

const web = join(import.meta.dir, "..");
const dist = join(web, "dist");
const MAX_LANDING_JS_GZIP = 25 * 1024;
const MAX_APP_JS_GZIP = 60 * 1024;
const MAX_SW_GZIP = 4 * 1024;
const MAX_CSS_GZIP = 30 * 1024;
// Raw bytes of all of dist/: the app bundle with the core crypto is ~100 KB raw (~40 KB gzip).
const MAX_DIST = 300 * 1024;
/** The only absolute URLs allowed in the output; none of them is fetched by the page. */
const ALLOWED_URLS = [REPO_URL, DEFAULT_RELAY, EXAMPLE_RELAY, "http://www.w3.org/2000/svg"];

const files = () => [...new Bun.Glob("**/*").scanSync({ cwd: dist })];
const read = (f: string) => readFileSync(join(dist, f), "utf8");
const gzipSize = (exts: string) =>
  files()
    .filter((f) => f.endsWith(exts))
    .reduce((n, f) => n + Bun.gzipSync(new Uint8Array(readFileSync(join(dist, f)))).length, 0);
let html = "";
let appHtml = "";

/** The hashed script files an HTML page loads (script tags and modulepreload links). */
const scriptsOf = (page: string) =>
  [...page.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1] ?? "");
const gz = (f: string) => Bun.gzipSync(new Uint8Array(readFileSync(join(dist, f)))).length;

beforeAll(async () => {
  const proc = Bun.spawn(["bun", "build.ts"], { cwd: web, stdout: "pipe", stderr: "pipe" });
  expect(await proc.exited).toBe(0);
  html = read("index.html");
  appHtml = read("app/index.html");
}, 60_000);

test("index.html is prerendered with every section", () => {
  expect(html).toContain("three words</span>.</h1>");
  for (const id of ["install", "how", "security", "features", "commands", "faq"]) {
    expect(html).toContain(`<section id="${id}" aria-labelledby="${id}-title"`);
    expect(html).toContain(`id="${id}-title"`);
  }
  expect(html).toContain(INSTALL_COMMAND);
  expect(html).toContain(EXAMPLE_CODE);
  expect(html).toContain(`href="${REPO_URL}"`);
  // Skip-link target must be focusable for Safari/VoiceOver.
  expect(html).toContain('<main id="main" tabindex="-1">');
});

test("interactive islands have their prerendered markup", () => {
  expect(html).toContain("data-demo");
  expect(html).toContain("data-replay");
  expect(html.match(/role="tablist"/g)?.length).toBe(2);
  expect(html).toContain("data-detect-os");
  expect(html.match(/<details/g)?.length ?? 0).toBeGreaterThanOrEqual(5);
  expect(html.match(/data-copy="/g)?.length ?? 0).toBeGreaterThanOrEqual(15);
});

test("live stats are prerendered hidden and use known figures", () => {
  // Revealed only by scripts/stats.ts after a valid /v1/stats answer: no broken zeros without it.
  expect(html).toContain('<section id="live" aria-labelledby="live-title" hidden="" data-stats=""');
  expect(html).toMatch(/<a href="#live" data-stats="" hidden=""/);
  expect(html.match(/data-stats=""/g)?.length).toBe(2);
  const keys = [...html.matchAll(/data-(?:stat|bar)="([^"]*)"/g)].map((m) => m[1] ?? "");
  expect(keys.length).toBeGreaterThanOrEqual(15);
  for (const k of keys) expect(FIGURES[k], k).toBeDefined();
});

test("head has social meta, theme colours and an inline favicon", () => {
  for (const meta of ['property="og:title"', 'name="twitter:card"', 'name="description"']) {
    expect(html).toContain(meta);
  }
  expect(html.match(/name="theme-color"/g)?.length).toBe(2);
  expect(html).toContain('rel="icon" href="data:image/svg+xml,');
});

test("one same-origin script, no inline scripts", () => {
  const scripts = html.match(/<script[^>]*>/g) ?? [];
  expect(scripts).toHaveLength(1);
  expect(scripts[0]).toMatch(/type="module"[^>]*src="\/assets\/[^"]+\.js"/);
  expect(html).not.toMatch(/<script[^>]*>[^<]+<\/script>/);
});

test("no external URLs or requests in the output", () => {
  for (const f of files().filter((x) => /\.(html|css|js)$/.test(x))) {
    // Comments (e.g. the Tailwind licence banner) never trigger a request.
    const text = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const url of text.match(/https?:\/\/[^\s"'<>)`]+/g) ?? []) {
      expect(
        ALLOWED_URLS.some((ok) => url.startsWith(ok)),
        `${f}: ${url}`,
      ).toBe(true);
    }
    expect(text).not.toMatch(/\b(?:src|srcset)="(?:https?:)?\/\//);
    expect(text).not.toMatch(/<link[^>]+href="(?:https?:)?\/\//);
    expect(text).not.toMatch(/url\(\s*["']?(?:https?:)?\/\//);
    expect(text).not.toMatch(/@import\s+["']?(?:url\()?["']?https?:/);
  }
});

test("landing and app each load exactly one hashed script, nothing is shared", () => {
  const landing = scriptsOf(html);
  const app = scriptsOf(appHtml);
  expect(landing).toHaveLength(1);
  expect(app).toHaveLength(1);
  expect(landing[0]).not.toBe(app[0]);
  for (const f of [...landing, ...app]) {
    expect(f).toMatch(/^\/assets\/[\w-]+-[\w-]{8}\.js$/);
    // A bare `import"./x.js"` would pull in another chunk (and make the pages depend on each other).
    expect(read(f.slice(1)), f).not.toMatch(/\bimport\s*["'(]/);
  }
});

test("app page: prerendered, one external script, no inline script or style", () => {
  expect(appHtml).toContain('data-view="send-idle"');
  expect(appHtml).toContain('data-view="receive-error"');
  expect(appHtml.match(/<script[^>]*>/g) ?? []).toHaveLength(1);
  expect(appHtml).toMatch(/<script type="module" crossorigin src="\/assets\/[^"]+\.js">/);
  expect(appHtml).not.toMatch(/<script[^>]*>[^<]+<\/script>/);
  expect(appHtml).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
  expect(html).not.toContain("/src/app/");
});

test("JS, CSS and sw.js stay within budget (gzip), dist is small", () => {
  const landing = scriptsOf(html)[0] ?? "";
  const app = scriptsOf(appHtml)[0] ?? "";
  expect(gz(landing.slice(1))).toBeLessThanOrEqual(MAX_LANDING_JS_GZIP);
  expect(gz(app.slice(1))).toBeLessThanOrEqual(MAX_APP_JS_GZIP);
  expect(gz("app/sw.js")).toBeLessThanOrEqual(MAX_SW_GZIP);
  // Both pages link the same stylesheet.
  expect(files().filter((f) => f.endsWith(".css"))).toHaveLength(1);
  expect(gzipSize(".css")).toBeLessThanOrEqual(MAX_CSS_GZIP);
  expect(
    files()
      .filter((f) => f.endsWith(".js"))
      .sort(),
  ).toEqual([landing.slice(1), app.slice(1), "app/sw.js"].sort());
  const total = files().reduce((n, f) => n + statSync(join(dist, f)).size, 0);
  expect(total).toBeLessThanOrEqual(MAX_DIST);
});

test("sw.js is present at the fixed /app/ path and serves only /app/dl/", () => {
  const sw = read("app/sw.js");
  expect(sw).toMatch(/app.{1,2}dl/); // inside a regex literal
  expect(sw).toContain("skipWaiting");
  expect(sw).toContain("claim");
  expect(sw).not.toMatch(/\bcaches\b/);
  expect(files()).not.toContain("sw.js");
});

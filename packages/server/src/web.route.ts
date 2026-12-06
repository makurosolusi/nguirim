import { existsSync } from "node:fs";
import { join } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError } from "./api.http.ts";

/** Looks up a landing-page asset by path relative to the site root (e.g. "index.html"). */
export type AssetLookup = (path: string) => Blob | undefined;

/**
 * Maps files embedded by `bun build --asset=<dir>` to site paths: `web/assets/x.css` -> `assets/x.css`.
 * Files outside `dir` (e.g. other embedded modules) are ignored.
 */
export function embeddedAssets(files: readonly (Blob & { name?: string })[], dir: string) {
  const assets = new Map<string, Blob>();
  for (const file of files) {
    const name = file.name?.replaceAll("\\", "/");
    if (name?.startsWith(`${dir}/`)) assets.set(name.slice(dir.length + 1), file);
  }
  return assets;
}

/** Reads a built landing page (packages/web/dist) from disk into site-path assets; empty if the dir is missing. */
export function diskAssets(dir: string) {
  const assets = new Map<string, Blob>();
  if (!existsSync(dir)) return assets;
  for (const rel of new Bun.Glob("**/*").scanSync({ cwd: dir })) {
    const file = Bun.file(join(dir, rel));
    if (file.size > 0) assets.set(rel.replaceAll("\\", "/"), file);
  }
  return assets;
}

/** The slice of Bun's server the page-view hook needs (peer address lookup). */
type ViewServer = { requestIP(request: Request): { address: string } | null };

const APP_PREFIX = "app/";
const IMMUTABLE = "public, max-age=31536000, immutable";
const APP_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types nguirim-sw";

/** Security and caching headers of a web page response: hashed `assets/` are immutable, the rest revalidates. */
function pageHeaders(name: string): Record<string, string> {
  const headers: Record<string, string> = {
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "cache-control": /(^|\/)assets\//.test(name) ? IMMUTABLE : "no-cache",
  };
  if (name.startsWith(APP_PREFIX)) {
    headers["content-security-policy"] = APP_CSP;
    headers["cross-origin-opener-policy"] = "same-origin";
  }
  return headers;
}

/** GET /healthz, `/app` (301 to `/app/`) and the landing page + web app (`GET /*`) served from an asset lookup. */
export function webRoutes(
  assets: AssetLookup,
  onLandingView: (request: Request, server: ViewServer | null) => void = () => undefined,
) {
  const notFound = () => new ApiError(ErrorCode.BAD_REQUEST, "Nothing here.", {}, 404);
  return new Elysia()
    .get("/healthz", () =>
      Response.json({ ok: true }, { headers: { "cache-control": "no-store" } }),
    )
    .get("/*", ({ path, request, server }) => {
      // Elysia folds `/app/` into `/app`, so the redirect lives here where the raw path is visible.
      if (path === "/app") {
        // 308 + no-cache: browsers cache a 301 for good, which would pin the redirect.
        const { search } = new URL(request.url);
        return new Response(null, {
          status: 308,
          headers: { location: `/app/${search}`, "cache-control": "no-cache" },
        });
      }
      let name = path.slice(1);
      if (name === "" || name.endsWith("/")) name += "index.html";
      // /app/dl/* only exists inside the Service Worker, never as a server file.
      if (name.split("/").includes("..") || name.startsWith(`${APP_PREFIX}dl/`)) throw notFound();
      const asset = assets(name);
      if (!asset) throw notFound();
      if (path === "/") onLandingView(request, server);
      return new Response(asset, { headers: pageHeaders(name) });
    });
}

import { existsSync } from "node:fs";
import { join } from "node:path";
import { createApp, serveOptions } from "./app.route.ts";
import { loadConfig } from "./server.config.ts";
import { type AssetLookup, embeddedAssets } from "./web.route.ts";

const WEB_DIST = join(import.meta.dir, "..", "..", "web", "dist");
/** Directory the build embeds the landing page under (`--asset=web`, scripts/build-binary.ts). */
const EMBEDDED_WEB_DIR = "web";
const FALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>nguirim</title><p>nguirim relay is running</p>`;

/** Landing assets: files embedded in the compiled binary, else packages/web/dist, else a tiny page. */
function loadAssets(): AssetLookup {
  const assets = embeddedAssets(
    Bun.embeddedFiles as (Blob & { name?: string })[],
    EMBEDDED_WEB_DIR,
  );
  if (assets.size === 0 && existsSync(WEB_DIST)) {
    for (const rel of new Bun.Glob("**/*").scanSync({ cwd: WEB_DIST })) {
      const file = Bun.file(join(WEB_DIST, rel));
      if (file.size > 0) assets.set(rel.replaceAll("\\", "/"), file);
    }
  }
  if (assets.size === 0) assets.set("index.html", new Blob([FALLBACK_PAGE], { type: "text/html" }));
  return (path) => assets.get(path);
}

if (import.meta.main) {
  const config = loadConfig();
  const { app, startSweeper } = createApp({ config, assets: loadAssets() });
  startSweeper();
  app.listen(serveOptions(config));
  console.log(`nguirim relay listening on http://${config.host}:${app.server?.port}`);
}

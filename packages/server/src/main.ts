import { join } from "node:path";
import { createApp, serveOptions } from "./app.route.ts";
import { loadConfig } from "./server.config.ts";
import { StatsStore } from "./stats.store.ts";
import { type AssetLookup, diskAssets, embeddedAssets } from "./web.route.ts";

const STATS_FLUSH_MS = 30_000;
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
  if (assets.size === 0) {
    for (const [path, file] of diskAssets(WEB_DIST)) assets.set(path, file);
    if (assets.size === 0) console.warn("landing page not built; run `bun run build:web`");
  }
  if (assets.size === 0) assets.set("index.html", new Blob([FALLBACK_PAGE], { type: "text/html" }));
  return (path) => assets.get(path);
}

if (import.meta.main) {
  const config = loadConfig();
  const stats = new StatsStore(Date.now, config.statsFile);
  const { app, startSweeper } = createApp({ config, assets: loadAssets(), stats });
  startSweeper();
  setInterval(() => stats.flush(), STATS_FLUSH_MS).unref();
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      stats.flush();
      process.exit(0);
    });
  }
  app.listen(serveOptions(config));
  console.log(`nguirim relay listening on http://${config.host}:${app.server?.port}`);
}

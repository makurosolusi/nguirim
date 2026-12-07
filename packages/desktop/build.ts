// Prerenders the desktop window to dist/index.html; Vite + Tailwind emit one hashed script and stylesheet.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { DesktopPage } from "./src/DesktopPage.tsx";

const root = import.meta.dir;
const tmp = join(root, ".build");

// Same trick as the web build: lucide's repeated presentation attributes live in styles.css once.
const LUCIDE_DEFAULTS =
  / xmlns="http:\/\/www\.w3\.org\/2000\/svg"( width="24" height="24" viewBox="0 0 24 24") fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"( class="lucide)/g;
const body = renderToStaticMarkup(DesktopPage()).replace(LUCIDE_DEFAULTS, "$1$2");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>nguirim</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="/src/styles.css">
<script type="module" src="/src/main.ts"></script>
</head>
<body class="bg-background font-sans text-foreground antialiased">
${body}
</body>
</html>
`;

rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
writeFileSync(join(tmp, "index.html"), html);
try {
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [tailwindcss()],
    build: {
      outDir: join(root, "dist"),
      emptyOutDir: true,
      modulePreload: { polyfill: false },
      rollupOptions: { input: join(tmp, "index.html") },
    },
  });
  renameSync(join(root, "dist", ".build", "index.html"), join(root, "dist", "index.html"));
  rmSync(join(root, "dist", ".build"), { recursive: true });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

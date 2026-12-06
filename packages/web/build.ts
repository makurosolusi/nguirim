// Prerenders the landing page and /app/ to static HTML; Vite + Tailwind emit hashed JS/CSS, Bun.build emits sw.js.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { AppPage } from "./src/app/AppPage.tsx";
import { Landing } from "./src/Landing.tsx";

const root = import.meta.dir;
const tmp = join(root, ".build");

// Inline SVG favicon (data URI): no extra request.
const favicon = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#171717"/><path d="M9 22V10l14 12V10" fill="none" stroke="#fafafa" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
);
const title = "nguirim: send files to any device with three words";
const description =
  "Send files, folders, text or the clipboard between laptop, server and phone with a three-word code. End-to-end encrypted, direct over the LAN, no account.";

// Each page has exactly one script; Vite bundles and minifies it into one same-origin file.
const page = (o: {
  title: string;
  description: string;
  script: string;
  body: string;
  bodyClass: string;
}) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${o.title}</title>
<meta name="description" content="${o.description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${o.title}">
<meta property="og:description" content="${o.description}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${o.title}">
<meta name="twitter:description" content="${o.description}">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0a0a0a" media="(prefers-color-scheme: dark)">
<link rel="icon" href="data:image/svg+xml,${favicon}">
<link rel="stylesheet" href="/src/styles.css">
<script type="module" src="${o.script}"></script>
</head>
<body class="${o.bodyClass}">
${o.body}
</body>
</html>
`;
const bodyClass = "bg-background font-sans text-foreground antialiased";

/**
 * Prerendered markup: lucide icons repeat the same presentation attributes on every <svg>;
 * styles.css sets them once for `.lucide` (keeps dist/ inside its raw-size budget).
 */
const LUCIDE_DEFAULTS =
  / xmlns="http:\/\/www\.w3\.org\/2000\/svg"( width="24" height="24" viewBox="0 0 24 24") fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"( class="lucide)/g;
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(el).replace(LUCIDE_DEFAULTS, "$1$2");
const landing = page({
  title,
  description,
  script: "/src/scripts/main.ts",
  body: render(Landing()),
  bodyClass,
});
const app = page({
  title: "nguirim: send or receive in your browser",
  description:
    "Send or receive files and text with a three-word code, right in the browser. End-to-end encrypted, no account.",
  script: "/src/app/main.ts",
  body: render(AppPage()),
  bodyClass,
});

rmSync(tmp, { recursive: true, force: true });
mkdirSync(join(tmp, "app"), { recursive: true });
writeFileSync(join(tmp, "index.html"), landing);
writeFileSync(join(tmp, "app", "index.html"), app);
try {
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [tailwindcss()],
    build: {
      outDir: join(root, "dist"),
      emptyOutDir: true,
      // Every supported browser has native modulepreload; the polyfill would be a chunk both pages share.
      modulePreload: { polyfill: false },
      rollupOptions: { input: [join(tmp, "index.html"), join(tmp, "app", "index.html")] },
    },
  });
  mkdirSync(join(root, "dist", "app"), { recursive: true });
  renameSync(join(root, "dist", ".build", "index.html"), join(root, "dist", "index.html"));
  renameSync(
    join(root, "dist", ".build", "app", "index.html"),
    join(root, "dist", "app", "index.html"),
  );
  rmSync(join(root, "dist", ".build"), { recursive: true });
  // The Service Worker is a separate file at a fixed URL (/app/sw.js, scope /app/): no hash, no chunks.
  const sw = await Bun.build({
    entrypoints: [join(root, "src", "app", "sw.ts")],
    outdir: join(root, "dist", "app"),
    naming: "sw.js",
    minify: true,
    target: "browser",
  });
  if (!sw.success) throw new Error(`sw.js build failed: ${sw.logs.join("; ")}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

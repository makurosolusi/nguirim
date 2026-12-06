// Prerenders the landing page to static HTML, then lets Vite + Tailwind emit one CSS and one JS file.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { Landing } from "./src/Landing.tsx";

const root = import.meta.dir;
const tmp = join(root, ".build");

// Inline SVG favicon (data URI): no extra request.
const favicon = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#16161a"/><path d="M9 22V10l14 12V10" fill="none" stroke="#4ade80" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
);
const title = "nguirim: send files to any device with three words";
const description =
  "Send files, folders, text or the clipboard between laptop, server and phone with a three-word code. End-to-end encrypted, direct over the LAN, no account.";

// The only script is src/scripts/main.ts; Vite bundles and minifies it into one same-origin file.
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="theme-color" content="#fbfaf7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0a0b0d" media="(prefers-color-scheme: dark)">
<link rel="icon" href="data:image/svg+xml,${favicon}">
<link rel="stylesheet" href="/src/styles.css">
<script type="module" src="/src/scripts/main.ts"></script>
</head>
<body class="bg-bg font-sans text-fg antialiased selection:bg-accent-soft">
${renderToStaticMarkup(Landing())}
</body>
</html>
`;

rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp);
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
      rollupOptions: { input: join(tmp, "index.html") },
    },
  });
  renameSync(join(root, "dist", ".build", "index.html"), join(root, "dist", "index.html"));
  rmSync(join(root, "dist", ".build"), { recursive: true });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

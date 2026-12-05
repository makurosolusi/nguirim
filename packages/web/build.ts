// Prerenders the landing page to static HTML, then lets Vite + Tailwind emit the one CSS file.
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { Landing } from "./src/Landing.tsx";

const root = import.meta.dir;
const tmp = join(root, ".build");

// Inline SVG favicon (data URI): no extra request. The copy button is the only script.
const favicon = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#18181b"/><path d="M9 22V10l14 12V10" fill="none" stroke="#fff" stroke-width="3"/></svg>',
);
const copyScript =
  'document.addEventListener("click",e=>{const b=e.target.closest("[data-copy]");if(!b)return;navigator.clipboard.writeText(b.dataset.copy).then(()=>{const[a,c]=b.children;a.classList.add("hidden");c.classList.remove("hidden");setTimeout(()=>{c.classList.add("hidden");a.classList.remove("hidden")},1500)})})';

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>nguirim - send files with a short code</title>
<meta name="description" content="Send files, folders or text to another computer with a short code. End-to-end encrypted, open source.">
<link rel="icon" href="data:image/svg+xml,${favicon}">
<link rel="stylesheet" href="/src/styles.css">
</head>
<body class="bg-white text-zinc-900 antialiased dark:bg-zinc-950 dark:text-zinc-100">
${renderToStaticMarkup(Landing())}
<script>${copyScript}</script>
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

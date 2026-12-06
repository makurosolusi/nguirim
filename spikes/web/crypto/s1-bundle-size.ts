// S1: minified browser bundle sizes (Bun.build + Vite/rolldown), gzip level 9.
import { gzipSync } from "node:zlib";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const here = import.meta.dir;
const entries = ["crypto-nohash", "crypto-ed25519-trap", "crypto", "qr", "total"];
const kb = (n: number) => (n / 1024).toFixed(2);
const gz = (b: Uint8Array | string) => gzipSync(b, { level: 9 }).length;

const viteReq = createRequire(join(here, "../../../packages/web/package.json"));
const vite = await import(viteReq.resolve("vite"));
console.log("vite", vite.version);

for (const e of entries) {
  const f = join(here, "entries", `${e}.ts`);
  const r = await Bun.build({ entrypoints: [f], target: "browser", minify: true, format: "esm" });
  const code = await r.outputs[0]!.text();
  await vite.build({
    configFile: false, logLevel: "silent", root: here,
    build: { write: false, minify: true, lib: { entry: f, formats: ["es"], fileName: "o" }, target: "es2022" },
  }).then((out: any) => {
    const c = (Array.isArray(out) ? out[0] : out).output[0].code as string;
    console.log(`${e.padEnd(22)} bun raw=${kb(code.length)} gz=${kb(gz(code))} | vite raw=${kb(c.length)} gz=${kb(gz(c))} KB`);
  });
}

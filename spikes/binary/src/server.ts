import { Elysia } from "elysia";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";

async function main() {
  const DIR = join(dirname(Bun.main), "static");
  console.log("importmetadir:", import.meta.dir);
  console.log("embeddedFiles:", Bun.embeddedFiles.map((b: any) => b.name));
  try { console.log("readdir:", readdirSync(DIR)); } catch (e) { console.log("readdir err:", (e as Error).message); }
  
  const app = new Elysia()
    .get("/health", () => "ok")
    .get("/*", async ({ params, set }) => {
      const rel = params["*"] || "index.html";
      if (rel.includes("..")) { set.status = 400; return "bad"; }
      const f = Bun.file(join(DIR, rel));
      if (!(await f.exists())) { set.status = 404; return "nf"; }
      return f;
    })
    .listen({ port: Number(process.env.PORT ?? 0), hostname: "127.0.0.1" });
  console.log("listening", app.server?.port);
  if (process.argv.includes("--exit")) {
    for (const p of ["/health", "/", "/app.css", "/sub/x.txt"]) {
      const r = await fetch(`http://127.0.0.1:${app.server?.port}${p}`);
      console.log(p, r.status, JSON.stringify((await r.text()).slice(0, 30)));
    }
    process.exit(0);
  }
}
main();

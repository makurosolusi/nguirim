// Serves the built dist/ like the relay will (redirect, directory index, CSP on /app/) for e2e tests.
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

export const web = join(import.meta.dir, "..", "..");
export const dist = join(web, "dist");
/** The /app/ CSP from PLAN/web-client-plan.md section 2. */
export const APP_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types nguirim-sw";

/** Serve dist/ the way the relay will: /app redirect, index.html for directories, CSP on /app/. */
export function serveDist(
  extra: Record<string, string> = {},
  csp: string = APP_CSP,
): ReturnType<typeof Bun.serve> {
  return Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      const script = extra[path];
      if (script !== undefined)
        return new Response(script, {
          headers: { "content-type": "text/javascript", "content-security-policy": csp },
        });
      if (path === "/app") return Response.redirect(new URL("/app/", req.url), 301);
      let file = join(dist, path);
      if (!file.startsWith(dist)) return new Response("Not found", { status: 404 });
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) return new Response("Not found", { status: 404 });
      const headers: Record<string, string> = { "x-content-type-options": "nosniff" };
      if (path.startsWith("/app/")) {
        headers["content-security-policy"] = csp;
        headers["cross-origin-opener-policy"] = "same-origin";
      }
      return new Response(Bun.file(file), { headers });
    },
  });
}

/** Run the web build so dist/ matches the sources. */
export async function buildWeb(): Promise<void> {
  const build = Bun.spawn(["bun", "build.ts"], { cwd: web, stdout: "ignore", stderr: "pipe" });
  if ((await build.exited) !== 0) {
    throw new Error(`web build failed: ${await new Response(build.stderr).text()}`);
  }
}

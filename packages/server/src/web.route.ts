import { ErrorCode } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError } from "./api.http.ts";

/** Looks up a landing-page asset by path relative to the site root (e.g. "index.html"). */
export type AssetLookup = (path: string) => Blob | undefined;

/** GET /healthz and the landing page (`GET /*`) served from an asset lookup. */
export function webRoutes(assets: AssetLookup) {
  return new Elysia()
    .get("/healthz", () =>
      Response.json({ ok: true }, { headers: { "cache-control": "no-store" } }),
    )
    .get("/*", ({ path }) => {
      const name = path === "/" ? "index.html" : path.slice(1);
      const asset = name.includes("..") ? undefined : assets(name);
      if (!asset) throw new ApiError(ErrorCode.BAD_REQUEST, "Nothing here.", {}, 404);
      return new Response(asset);
    });
}

import { Elysia } from "elysia";
import type { AppContext } from "./app.route.ts";

const STATS_MAX_AGE_S = 15;

/** GET /v1/stats: aggregate counters, cacheable for a few seconds. */
export function statsRoutes({ stats, store }: AppContext) {
  return new Elysia().get("/v1/stats", ({ set }) => {
    set.headers["cache-control"] = `public, max-age=${STATS_MAX_AGE_S}`;
    return stats.snapshot(store.size);
  });
}

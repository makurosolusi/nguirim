import { CHUNK_SIZE, ErrorCode, SERVER_IDLE_TIMEOUT_S } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError, errorResponse } from "./api.http.ts";
import { mailboxRoutes } from "./mailbox.route.ts";
import { originGuard } from "./origin.guard.ts";
import { type Clock, RateLimiter } from "./ratelimit.service.ts";
import { relayHttpRoutes } from "./relay-http.route.ts";
import { relayWsRoutes } from "./relay-ws.route.ts";
import { roomRoutes } from "./room.route.ts";
import { RoomStore } from "./room.store.ts";
import type { ServerConfig } from "./server.config.ts";
import { type AssetLookup, webRoutes } from "./web.route.ts";

const REQUEST_HEADROOM_BYTES = 1024 * 1024;
const HTTP_NOT_FOUND = 404;
const SWEEP_INTERVAL_MS = 10_000;

/** Everything the route plugins share. */
export interface AppContext {
  /** TCP peer address of a request; a seam so tests can simulate non-loopback peers. */
  peerIp: PeerLookup;
  config: ServerConfig;
  store: RoomStore;
  limiter: RateLimiter;
}

export type PeerLookup = (
  request: Request,
  server: { requestIP(request: Request): { address: string } | null } | null,
) => string | undefined;

export interface AppDeps {
  peerIp?: PeerLookup;
  config: ServerConfig;
  assets: AssetLookup;
  /** Injectable clock (ms) for tests. */
  now?: Clock;
}

/** Composes the relay: routes under /v1, landing page, and the ErrorCode JSON error mapper. */
export function createApp({
  config,
  assets,
  now = Date.now,
  peerIp = (request, server) => server?.requestIP(request)?.address,
}: AppDeps) {
  const ctx: AppContext = {
    peerIp,
    config,
    store: new RoomStore(config, now),
    limiter: new RateLimiter(now),
  };
  const app = new Elysia()
    .onRequest(({ request }) => originGuard(request, config.allowedOrigins))
    .onError(({ error, code, request }) => {
      if (error instanceof ApiError) return errorResponse(error);
      if (code === "NOT_FOUND") {
        return errorResponse(
          new ApiError(ErrorCode.BAD_REQUEST, "Nothing here.", {}, HTTP_NOT_FOUND),
        );
      }
      if (code === "PARSE" || code === "VALIDATION") {
        return errorResponse(
          new ApiError(ErrorCode.BAD_REQUEST, "That request could not be read."),
        );
      }
      const url = new URL(request.url);
      console.error(`unhandled error (${code}) on ${request.method} ${url.pathname}:`, error);
      return errorResponse(new ApiError(ErrorCode.INTERNAL, "The relay hit an error — try again."));
    })
    .onBeforeHandle(({ set, path }) => {
      if (path.startsWith("/v1/")) set.headers["cache-control"] = "no-store";
    })
    .use(roomRoutes(ctx))
    .use(mailboxRoutes(ctx))
    .use(relayHttpRoutes(ctx))
    .use(relayWsRoutes(ctx))
    .use(webRoutes(assets));
  /** Expires rooms and idle rate-limit buckets; `startSweeper` runs it on a timer. */
  const sweep = () => {
    ctx.store.sweep();
    ctx.limiter.sweep();
  };
  const startSweeper = () => {
    const timer = setInterval(sweep, SWEEP_INTERVAL_MS);
    timer.unref();
    return timer;
  };
  return { app, store: ctx.store, limiter: ctx.limiter, sweep, startSweeper };
}

/** Bun.serve options of the relay: idle timeout for long-polls and the request body cap. */
export function serveOptions(config: ServerConfig) {
  return {
    port: config.port,
    hostname: config.host,
    idleTimeout: SERVER_IDLE_TIMEOUT_S,
    maxRequestBodySize: CHUNK_SIZE + REQUEST_HEADROOM_BYTES,
  };
}

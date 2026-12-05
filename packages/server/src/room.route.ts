import { ErrorCode } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError } from "./api.http.ts";
import type { AppContext } from "./app.route.ts";
import { clientIp, ipKey } from "./ratelimit.service.ts";

/** POST /v1/rooms, POST /v1/rooms/:np/join, DELETE /v1/rooms/:np. */
export function roomRoutes({ config, store, limiter }: AppContext) {
  const limit = (kind: string, perMin: number, ip: string) => {
    const wait = limiter.take(`${kind}:${ipKey(ip)}`, perMin);
    if (wait > 0) {
      throw new ApiError(ErrorCode.RATE_LIMITED, "Too many requests — wait a moment and retry.", {
        "retry-after": String(wait),
      });
    }
  };
  const ipOf = (request: Request, peer: string | undefined) =>
    clientIp(request, peer, config.trustCfHeader);

  return new Elysia({ prefix: "/v1/rooms" })
    .post("", ({ request, server }) => {
      limit("create", config.rateCreatePerMin, ipOf(request, server?.requestIP(request)?.address));
      return Response.json(store.create(), { status: 201 });
    })
    .post("/:np/join", ({ request, server, params }) => {
      limit("join", config.rateJoinPerMin, ipOf(request, server?.requestIP(request)?.address));
      return Response.json({ token: store.join(params.np) });
    })
    .delete("/:np", ({ request, params }) => {
      const { room } = store.authenticate(params.np, request.headers.get("authorization"));
      store.remove(room.nameplate);
      return new Response(null, { status: 204 });
    });
}

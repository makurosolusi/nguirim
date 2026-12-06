import { ErrorCode, type Side } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError, readCapped } from "./api.http.ts";
import type { AppContext } from "./app.route.ts";
import { clientIp, ipKey } from "./ratelimit.service.ts";
import type { Room } from "./room.store.ts";
import { parseSenderReport } from "./stats.report.ts";

const MAX_REPORT_BODY = 1024;

/** POST /v1/rooms, POST /v1/rooms/:np/join, DELETE /v1/rooms/:np. */
export function roomRoutes({ config, store, limiter, peerIp, stats }: AppContext) {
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

  /**
   * Counts the transfer a DELETE ends: the sender's report if valid, a body-less delete of a joined
   * room as completed (old clients), nothing for an invalid report or a receiver's report.
   */
  const settleStats = async (request: Request, room: Room, side: Side) => {
    let raw: Uint8Array;
    try {
      raw = await readCapped(request, MAX_REPORT_BODY);
    } catch (err) {
      if (err instanceof ApiError) return; // oversized report: ignored, the close still succeeds
      throw err;
    }
    if (raw.length === 0) {
      if (room.tokens.r) stats.transferEnded(null);
      return;
    }
    if (side !== "s") return;
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return; // not JSON: an invalid report is ignored
    }
    const report = parseSenderReport(body);
    if (report) stats.transferEnded(report);
  };

  return new Elysia({ prefix: "/v1/rooms" })
    .post("", ({ request, server }) => {
      limit("create", config.rateCreatePerMin, ipOf(request, peerIp(request, server)));
      return Response.json(store.create(), { status: 201 });
    })
    .post("/:np/join", ({ request, server, params }) => {
      limit("join", config.rateJoinPerMin, ipOf(request, peerIp(request, server)));
      return Response.json({ token: store.join(params.np) });
    })
    .delete("/:np", async ({ request, params }) => {
      const { room, side } = store.authenticate(params.np, request.headers.get("authorization"));
      if (!room.reported && !room.wrongCodeSeen) {
        room.reported = true;
        await settleStats(request, room, side);
      }
      store.remove(room.nameplate);
      return new Response(null, { status: 204 });
    });
}

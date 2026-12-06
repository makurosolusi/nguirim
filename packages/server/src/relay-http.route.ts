import { CHUNK_SIZE, ErrorCode } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError, parseIndex, readCapped } from "./api.http.ts";
import type { AppContext } from "./app.route.ts";

const RETRY_AFTER = { "retry-after": "1" };

/** PUT (sender) and GET (receiver) /v1/rooms/:np/chunks/:i, the HTTP fallback data path. */
export function relayHttpRoutes({ store, stats }: AppContext) {
  return new Elysia({ prefix: "/v1/rooms/:np/chunks" })
    .put("/:i", async ({ request, params }) => {
      const { room, side } = store.authenticate(params.np, request.headers.get("authorization"));
      if (side !== "s") {
        throw new ApiError(ErrorCode.UNAUTHORIZED, "Only the sender can upload chunks.");
      }
      const index = parseIndex(params.i, "Chunk index");
      // Refuse from Content-Length before reading the body so a rejected upload costs no memory.
      const declared = Number(request.headers.get("content-length") ?? 0);
      if (declared > 0) room.relay.admit(index, declared);
      const data = await readCapped(request, CHUNK_SIZE);
      const result = room.relay.put(index, data);
      if (result === "created") stats.relayed(data.length);
      return new Response(null, { status: result === "created" ? 201 : 200 });
    })
    .get("/:i", ({ request, params }) => {
      const { room, side } = store.authenticate(params.np, request.headers.get("authorization"));
      if (side !== "r") {
        throw new ApiError(ErrorCode.UNAUTHORIZED, "Only the receiver can download chunks.");
      }
      const chunk = room.relay.take(parseIndex(params.i, "Chunk index"));
      if (chunk === "pending") return new Response(null, { status: 202, headers: RETRY_AFTER });
      if (chunk === "gone") {
        throw new ApiError(ErrorCode.ROOM_EXPIRED, "That chunk was already delivered and freed.");
      }
      return new Response(chunk, { headers: { "content-type": "application/octet-stream" } });
    });
}

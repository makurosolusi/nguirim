import { ErrorCode, MAX_MAILBOX_MESSAGE } from "@nguirim/shared";
import { Elysia } from "elysia";
import { ApiError, parseIndex, readCapped } from "./api.http.ts";
import type { AppContext } from "./app.route.ts";

/** POST and GET /v1/rooms/:np/mailbox (GET long-polls up to MAILBOX_POLL_S). */
export function mailboxRoutes({ config, store, stats }: AppContext) {
  return new Elysia({ prefix: "/v1/rooms/:np/mailbox" })
    .post("", async ({ request, params }) => {
      const { room, side } = store.authenticate(params.np, request.headers.get("authorization"));
      const raw = await readCapped(request, MAX_MAILBOX_MESSAGE);
      let msg: unknown;
      try {
        msg = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        throw new ApiError(ErrorCode.BAD_REQUEST, "The message must be valid JSON.");
      }
      if (typeof msg !== "object" || msg === null || Array.isArray(msg)) {
        throw new ApiError(ErrorCode.BAD_REQUEST, "The message must be a JSON object.");
      }
      if (
        (msg as { t?: unknown; code?: unknown }).t === "abort" &&
        (msg as { code?: unknown }).code === ErrorCode.WRONG_CODE &&
        !room.wrongCodeSeen
      ) {
        room.wrongCodeSeen = true;
        stats.wrongCode();
      }
      if (!room.mailbox.post(side, msg)) {
        throw new ApiError(ErrorCode.TOO_LARGE, "The mailbox is full — start a new transfer.");
      }
      return new Response(null, { status: 204 });
    })
    .get("", async ({ request, params, query }) => {
      const { room, side } = store.authenticate(params.np, request.headers.get("authorization"));
      const after = query.after === undefined ? 0 : parseIndex(query.after, "after");
      const peer = side === "s" ? "r" : "s";
      const messages = await room.mailbox.read(
        peer,
        after,
        config.mailboxPollS * 1000,
        request.signal,
      );
      if (messages.length > 0) return Response.json({ messages });
      if (room.mailbox.closed) {
        throw new ApiError(ErrorCode.ROOM_NOT_FOUND, "The room was closed by the other side.");
      }
      return new Response(null, { status: 204 });
    });
}

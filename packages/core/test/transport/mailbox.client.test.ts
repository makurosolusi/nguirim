import { afterEach, expect, test } from "bun:test";
import { RoomClient, relayFetch } from "../../src/transport/mailbox.client.ts";

const realFetch = globalThis.fetch;
const calls: RequestInit[] = [];
afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});
function stubFetch(status = 204) {
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    calls.push(init ?? {});
    return new Response(null, { status });
  }) as typeof fetch;
}

test("relay requests bypass the HTTP cache (no lock between two tabs polling one mailbox)", async () => {
  stubFetch();
  await relayFetch(new URL("http://relay.test/v1/rooms/x/mailbox"), { method: "GET" }, "poll");
  expect(calls[0]?.cache).toBe("no-store");
});

test("deleting the room is keepalive, with and without a stats report", async () => {
  stubFetch();
  const room = new RoomClient(new URL("http://relay.test/"), "sapi", "tok", "send");
  expect(await room.remove({ ok: true, kind: "text", via: "ws", bytes: 3, durationMs: 9 })).toBe(
    true,
  );
  expect(await room.remove()).toBe(true);
  expect(calls.map((c) => [c.method, c.keepalive])).toEqual([
    ["DELETE", true],
    ["DELETE", true],
  ]);
});

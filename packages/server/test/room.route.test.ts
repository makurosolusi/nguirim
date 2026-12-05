import { describe, expect, test } from "bun:test";
import { WORDLIST } from "@nguirim/shared";
import { makeApp } from "./app.harness.ts";

describe("rooms", () => {
  test("create returns a wordlist nameplate and a sender token", async () => {
    const { call, clock } = makeApp();
    const res = await call("POST", "/v1/rooms");
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { nameplate: string; token: string; expiresAt: number };
    expect(WORDLIST).toContain(body.nameplate);
    expect(body.token.length).toBeGreaterThan(20);
    expect(body.expiresAt).toBe(clock.t + 600_000);
  });

  test("first join gets a receiver token, second join is 409 ROOM_CLAIMED", async () => {
    const { call } = makeApp();
    const { nameplate } = (await (await call("POST", "/v1/rooms")).json()) as { nameplate: string };
    const first = await call("POST", `/v1/rooms/${nameplate}/join`);
    expect(first.status).toBe(200);
    expect(((await first.json()) as { token: string }).token).toBeTruthy();
    const second = await call("POST", `/v1/rooms/${nameplate}/join`);
    expect(second.status).toBe(409);
    expect(((await second.json()) as { error: string }).error).toBe("ROOM_CLAIMED");
  });

  test("join of an unknown room is 404 with a JSON error", async () => {
    const res = await makeApp().call("POST", "/v1/rooms/nope/join");
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string; message: string };
    expect(body.error).toBe("ROOM_NOT_FOUND");
    expect(body.message.length).toBeGreaterThan(0);
  });

  test("missing or wrong token is 401", async () => {
    const { call, pair } = makeApp();
    const { np } = await pair();
    expect((await call("DELETE", `/v1/rooms/${np}`)).status).toBe(401);
    expect((await call("DELETE", `/v1/rooms/${np}`, { token: "wrong" })).status).toBe(401);
  });

  test("unclaimed room expires after the pairing TTL (410), then is gone", async () => {
    const { call, clock } = makeApp();
    const { nameplate } = (await (await call("POST", "/v1/rooms")).json()) as { nameplate: string };
    clock.t += 601_000;
    const res = await call("POST", `/v1/rooms/${nameplate}/join`);
    expect(res.status).toBe(410);
    expect(((await res.json()) as { error: string }).error).toBe("ROOM_EXPIRED");
    expect((await call("POST", `/v1/rooms/${nameplate}/join`)).status).toBe(404);
  });

  test("idle room expires after 120 s, authenticated requests refresh it", async () => {
    const { call, clock, pair } = makeApp();
    const { np, s } = await pair();
    clock.t += 100_000;
    expect((await call("GET", `/v1/rooms/${np}/mailbox`, { token: s })).status).toBe(204);
    clock.t += 100_000; // 200 s since join but only 100 s since the poll
    expect((await call("POST", `/v1/rooms/${np}/mailbox`, { token: s, body: "{}" })).status).toBe(
      204,
    );
    clock.t += 121_000;
    expect((await call("GET", `/v1/rooms/${np}/mailbox`, { token: s })).status).toBe(410);
  });

  test("a token from room A is rejected on room B", async () => {
    const { call, pair } = makeApp({ rateCreatePerMin: 100 });
    const a = await pair();
    const b = await pair();
    expect((await call("GET", `/v1/rooms/${b.np}/mailbox`, { token: a.s })).status).toBe(401);
    expect((await call("DELETE", `/v1/rooms/${b.np}`, { token: a.r })).status).toBe(401);
  });

  test("DELETE frees the nameplate and the other side sees 404", async () => {
    const { call, pair, store } = makeApp();
    const { np, s, r } = await pair();
    expect((await call("DELETE", `/v1/rooms/${np}`, { token: r })).status).toBe(204);
    expect(store.size).toBe(0);
    expect((await call("GET", `/v1/rooms/${np}/mailbox`, { token: s })).status).toBe(404);
  });

  test("503 ROOMS_FULL once every word is taken", async () => {
    const { call, store } = makeApp({ rateCreatePerMin: 100_000 });
    for (let i = 0; i < WORDLIST.length; i++) {
      expect((await call("POST", "/v1/rooms")).status).toBe(201);
    }
    expect(store.size).toBe(WORDLIST.length);
    const res = await call("POST", "/v1/rooms");
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("ROOMS_FULL");
  });
});

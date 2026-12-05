import { describe, expect, test } from "bun:test";
import { CHUNK_SIZE } from "@nguirim/shared";
import { makeApp } from "./app.harness.ts";

const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill);

describe("HTTP chunk relay", () => {
  test("PUT is idempotent: 201 then 200 for the same index", async () => {
    const { call, pair, store } = makeApp();
    const { np, s } = await pair();
    const url = `/v1/rooms/${np}/chunks/0`;
    expect((await call("PUT", url, { token: s, body: bytes(100) })).status).toBe(201);
    expect((await call("PUT", url, { token: s, body: bytes(100) })).status).toBe(200);
    expect(store.relayBytesUsed).toBe(100);
  });

  test("GET returns the bytes; 202 + Retry-After when not uploaded yet", async () => {
    const { call, pair } = makeApp();
    const { np, s, r } = await pair();
    const pending = await call("GET", `/v1/rooms/${np}/chunks/0`, { token: r });
    expect(pending.status).toBe(202);
    expect(pending.headers.get("retry-after")).toBe("1");
    await call("PUT", `/v1/rooms/${np}/chunks/0`, { token: s, body: bytes(10, 9) });
    const got = await call("GET", `/v1/rooms/${np}/chunks/0`, { token: r });
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes(10, 9));
  });

  test("5th chunk is 429 BUFFER_FULL with Retry-After; GET i frees chunks below i", async () => {
    const { call, pair, store } = makeApp();
    const { np, s, r } = await pair();
    for (let i = 0; i < 4; i++) {
      expect(
        (await call("PUT", `/v1/rooms/${np}/chunks/${i}`, { token: s, body: bytes(50) })).status,
      ).toBe(201);
    }
    const full = await call("PUT", `/v1/rooms/${np}/chunks/4`, { token: s, body: bytes(50) });
    expect(full.status).toBe(429);
    expect(full.headers.get("retry-after")).toBe("1");
    expect(((await full.json()) as { error: string }).error).toBe("BUFFER_FULL");

    expect((await call("GET", `/v1/rooms/${np}/chunks/2`, { token: r })).status).toBe(200);
    expect(store.relayBytesUsed).toBe(100); // chunks 2 and 3 remain
    expect(
      (await call("PUT", `/v1/rooms/${np}/chunks/4`, { token: s, body: bytes(50) })).status,
    ).toBe(201);
    // a freed chunk re-uploaded by a retrying sender is a harmless duplicate
    expect(
      (await call("PUT", `/v1/rooms/${np}/chunks/0`, { token: s, body: bytes(50) })).status,
    ).toBe(200);
    expect((await call("GET", `/v1/rooms/${np}/chunks/0`, { token: r })).status).toBe(410);
  });

  test("GET answered 202 frees chunks below the index (ROOM_BUFFER_CHUNKS=1 does not deadlock)", async () => {
    const { call, pair, store } = makeApp({ roomBufferChunks: 1 });
    const { np, s, r } = await pair();
    const put = (i: number) =>
      call("PUT", `/v1/rooms/${np}/chunks/${i}`, { token: s, body: bytes(50) });
    expect((await put(0)).status).toBe(201);
    expect((await put(1)).status).toBe(429);
    const pending = await call("GET", `/v1/rooms/${np}/chunks/1`, { token: r });
    expect(pending.status).toBe(202);
    expect(pending.headers.get("retry-after")).toBe("1");
    expect(store.relayBytesUsed).toBe(0);
    expect((await put(1)).status).toBe(201);
    expect((await call("GET", `/v1/rooms/${np}/chunks/1`, { token: r })).status).toBe(200);
  });

  test("413 above 4 MiB, and above MAX_TRANSFER_BYTES in total", async () => {
    const { call, pair } = makeApp({ maxTransferBytes: 150 });
    const { np, s } = await pair();
    const over = await call("PUT", `/v1/rooms/${np}/chunks/0`, {
      token: s,
      body: bytes(CHUNK_SIZE + 1),
    });
    expect(over.status).toBe(413);
    expect(((await over.json()) as { error: string }).error).toBe("TOO_LARGE");
    expect(
      (await call("PUT", `/v1/rooms/${np}/chunks/0`, { token: s, body: bytes(100) })).status,
    ).toBe(201);
    expect(
      (await call("PUT", `/v1/rooms/${np}/chunks/1`, { token: s, body: bytes(100) })).status,
    ).toBe(413);
  });

  test("global budget is shared across rooms and freed on DELETE", async () => {
    const { call, pair, store } = makeApp({ relayBufferBudgetBytes: 150, rateCreatePerMin: 100 });
    const a = await pair();
    const b = await pair();
    expect(
      (await call("PUT", `/v1/rooms/${a.np}/chunks/0`, { token: a.s, body: bytes(100) })).status,
    ).toBe(201);
    const blocked = await call("PUT", `/v1/rooms/${b.np}/chunks/0`, {
      token: b.s,
      body: bytes(100),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("1");
    await call("DELETE", `/v1/rooms/${a.np}`, { token: a.s });
    expect(store.relayBytesUsed).toBe(0);
    expect(
      (await call("PUT", `/v1/rooms/${b.np}/chunks/0`, { token: b.s, body: bytes(100) })).status,
    ).toBe(201);
  });

  test("a full buffer is refused from Content-Length before the body is read", async () => {
    const { call, pair } = makeApp({ roomBufferChunks: 1 });
    const { np, s } = await pair();
    await call("PUT", `/v1/rooms/${np}/chunks/0`, { token: s, body: bytes(10) });
    const res = await call("PUT", `/v1/rooms/${np}/chunks/1`, {
      token: s,
      headers: { "content-length": "10" },
      body: bytes(10),
    });
    expect(res.status).toBe(429);
    const huge = await call("PUT", `/v1/rooms/${np}/chunks/2`, {
      token: s,
      headers: { "content-length": String(CHUNK_SIZE + 1) },
      body: bytes(1),
    });
    expect(huge.status).toBe(413);
  });

  test("chunks of an expired room are freed by the TTL sweep", async () => {
    const { call, pair, store, clock, sweep } = makeApp();
    const { np, s } = await pair();
    await call("PUT", `/v1/rooms/${np}/chunks/0`, { token: s, body: bytes(500) });
    expect(store.relayBytesUsed).toBe(500);
    clock.t += 121_000;
    sweep();
    expect(store.relayBytesUsed).toBe(0);
    expect(store.size).toBe(0);
  });

  test("only the sender may PUT and only the receiver may GET", async () => {
    const { call, pair } = makeApp();
    const { np, s, r } = await pair();
    expect(
      (await call("PUT", `/v1/rooms/${np}/chunks/0`, { token: r, body: bytes(1) })).status,
    ).toBe(401);
    expect((await call("GET", `/v1/rooms/${np}/chunks/0`, { token: s })).status).toBe(401);
    expect(
      (await call("PUT", `/v1/rooms/${np}/chunks/x`, { token: s, body: bytes(1) })).status,
    ).toBe(400);
  });
});

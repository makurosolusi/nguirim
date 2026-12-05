import { describe, expect, test } from "bun:test";
import { makeApp } from "./app.harness.ts";

const post = (call: ReturnType<typeof makeApp>["call"], np: string, token: string, msg: unknown) =>
  call("POST", `/v1/rooms/${np}/mailbox`, { token, body: JSON.stringify(msg) });

describe("mailbox", () => {
  test("GET returns the peer's messages after n, in order, immediately", async () => {
    const { call, pair } = makeApp();
    const { np, s, r } = await pair();
    await post(call, np, s, { t: "pake", y: "a" });
    await post(call, np, s, { t: "confirm", mac: "b" });
    await post(call, np, r, { t: "pake", y: "mine" });

    const all = await call("GET", `/v1/rooms/${np}/mailbox?after=0`, { token: r });
    expect(all.status).toBe(200);
    expect(await all.json()).toEqual({
      messages: [
        { i: 1, msg: { t: "pake", y: "a" } },
        { i: 2, msg: { t: "confirm", mac: "b" } },
      ],
    });
    const rest = await call("GET", `/v1/rooms/${np}/mailbox?after=1`, { token: r });
    expect(((await rest.json()) as { messages: unknown[] }).messages).toHaveLength(1);
    // a side never reads its own messages
    const own = await call("GET", `/v1/rooms/${np}/mailbox`, { token: s });
    expect(((await own.json()) as { messages: { msg: { y: string } }[] }).messages[0]?.msg.y).toBe(
      "mine",
    );
  });

  test("long-poll times out with 204", async () => {
    const { call, pair } = makeApp({ mailboxPollS: 0.05 });
    const { np, r } = await pair();
    const started = performance.now();
    const res = await call("GET", `/v1/rooms/${np}/mailbox`, { token: r });
    expect(res.status).toBe(204);
    expect(performance.now() - started).toBeGreaterThanOrEqual(40);
  });

  test("a POST wakes a waiting long-poll", async () => {
    const { call, pair } = makeApp({ mailboxPollS: 5 });
    const { np, s, r } = await pair();
    const waiting = call("GET", `/v1/rooms/${np}/mailbox?after=0`, { token: r });
    await Bun.sleep(20);
    await post(call, np, s, { t: "pake", y: "late" });
    const res = await waiting;
    expect(res.status).toBe(200);
    expect(((await res.json()) as { messages: unknown[] }).messages).toHaveLength(1);
  });

  test("deleting the room wakes waiters with 404", async () => {
    const { call, pair } = makeApp({ mailboxPollS: 5 });
    const { np, s, r } = await pair();
    const waiting = call("GET", `/v1/rooms/${np}/mailbox`, { token: r });
    await Bun.sleep(20);
    await call("DELETE", `/v1/rooms/${np}`, { token: s });
    expect((await waiting).status).toBe(404);
  });

  test("rejects bodies over 64 KiB (413), non-JSON and non-objects (400)", async () => {
    const { call, pair } = makeApp();
    const { np, s } = await pair();
    const big = await call("POST", `/v1/rooms/${np}/mailbox`, {
      token: s,
      body: JSON.stringify({ pad: "x".repeat(65 * 1024) }),
    });
    expect(big.status).toBe(413);
    expect(((await big.json()) as { error: string }).error).toBe("TOO_LARGE");
    const junk = await call("POST", `/v1/rooms/${np}/mailbox`, { token: s, body: "not json" });
    expect(junk.status).toBe(400);
    expect((await post(call, np, s, [1])).status).toBe(400);
  });

  test("bad after is 400", async () => {
    const { call, pair } = makeApp();
    const { np, r } = await pair();
    expect((await call("GET", `/v1/rooms/${np}/mailbox?after=-1`, { token: r })).status).toBe(400);
  });
});

import { describe, expect, test } from "bun:test";
import { parseSenderReport } from "../src/stats.report.ts";
import { makeApp } from "./app.harness.ts";

const REPORT = { ok: true, kind: "files", via: "ws", bytes: 5000, durationMs: 1000 };
const stats = async (h: ReturnType<typeof makeApp>) => h.stats.snapshot(0);
const json = (body: unknown) => ({
  body: JSON.stringify(body),
  headers: { "content-type": "application/json" },
});

describe("GET /v1/stats", () => {
  test("serves the documented shape with a short public cache", async () => {
    const { call } = makeApp();
    const res = await call("GET", "/v1/stats");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=15");
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      [
        "activeRooms",
        "bytes",
        "pageViews",
        "since",
        "speed",
        "transfers",
        "transport",
        "uptimeSec",
        "visitors",
        "wrongCodesBlocked",
      ].sort(),
    );
    expect(body.transfers).toEqual({ total: 0, today: 0, files: 0, text: 0, failed: 0 });
  });

  test("counts landing views once per client and skips bots", async () => {
    const { call } = makeApp();
    const ua = { "user-agent": "Mozilla/5.0" };
    await call("GET", "/", { headers: ua });
    await call("GET", "/", { headers: ua });
    await call("GET", "/", { headers: { "user-agent": "Googlebot" } });
    await call("GET", "/healthz");
    const body = (await (await call("GET", "/v1/stats")).json()) as {
      visitors: { total: number };
      pageViews: { total: number };
    };
    expect(body.pageViews.total).toBe(2);
    expect(body.visitors.total).toBe(1);
  });

  test("an active room shows up", async () => {
    const { call, pair } = makeApp();
    await pair();
    const body = (await (await call("GET", "/v1/stats")).json()) as { activeRooms: number };
    expect(body.activeRooms).toBe(1);
  });
});

describe("sender report on DELETE", () => {
  test("a valid sender report is counted and the answer stays 204", async () => {
    const h = makeApp();
    const { np, s } = await h.pair();
    const res = await h.call("DELETE", `/v1/rooms/${np}`, { token: s, ...json(REPORT) });
    expect(res.status).toBe(204);
    const x = await stats(h);
    expect(x.transfers).toMatchObject({ total: 1, files: 1 });
    expect(x.transport.ws).toBe(1);
  });

  test("lan bytes are counted from the report, relay bytes are not", async () => {
    const h = makeApp();
    const { np, s } = await h.pair();
    await h.call("DELETE", `/v1/rooms/${np}`, { token: s, ...json({ ...REPORT, via: "lan" }) });
    expect((await stats(h)).bytes).toMatchObject({ lan: 5000, relay: 0 });
    const two = await h.pair();
    await h.call("DELETE", `/v1/rooms/${two.np}`, { token: two.s, ...json(REPORT) });
    expect((await stats(h)).bytes).toMatchObject({ lan: 5000, relay: 0, total: 5000 });
  });

  test("invalid reports are ignored but the delete still succeeds", async () => {
    const h = makeApp();
    const bad = [
      { ...REPORT, bytes: -1 },
      { ...REPORT, bytes: 2 ** 41 },
      { ...REPORT, durationMs: 8 * 86_400_000 },
      { ...REPORT, kind: "dir" },
      { ...REPORT, via: "pigeon" },
      { ...REPORT, bytes: 1.5 },
      { ok: "yes" },
      [1],
    ];
    for (const body of bad) {
      const { np, s } = await h.pair();
      expect((await h.call("DELETE", `/v1/rooms/${np}`, { token: s, ...json(body) })).status).toBe(
        204,
      );
    }
    const { np, s } = await h.pair();
    const garbage = { token: s, body: "not json" };
    expect((await h.call("DELETE", `/v1/rooms/${np}`, garbage)).status).toBe(204);
    const big = await h.pair();
    const huge = { token: big.s, body: "x".repeat(5000) };
    expect((await h.call("DELETE", `/v1/rooms/${big.np}`, huge)).status).toBe(204);
    expect((await stats(h)).transfers.total).toBe(0);
  });

  test("the receiver's report is ignored", async () => {
    const h = makeApp();
    const { np, r } = await h.pair();
    await h.call("DELETE", `/v1/rooms/${np}`, { token: r, ...json(REPORT) });
    expect((await stats(h)).transfers.total).toBe(0);
  });

  test("a second report for the same room is ignored", async () => {
    const h = makeApp();
    const { np, s, r } = await h.pair();
    await h.call("DELETE", `/v1/rooms/${np}`, { token: s, ...json(REPORT) });
    expect((await h.call("DELETE", `/v1/rooms/${np}`, { token: r })).status).toBe(404);
    expect((await stats(h)).transfers.total).toBe(1);
  });

  test("ok:false counts as failed; a body-less delete counts completed only once joined", async () => {
    const h = makeApp();
    const a = await h.pair();
    await h.call("DELETE", `/v1/rooms/${a.np}`, { token: a.s, ...json({ ok: false }) });
    const b = await h.pair();
    await h.call("DELETE", `/v1/rooms/${b.np}`, { token: b.s });
    const c = (await (await h.call("POST", "/v1/rooms")).json()) as {
      nameplate: string;
      token: string;
    };
    await h.call("DELETE", `/v1/rooms/${c.nameplate}`, { token: c.token });
    expect((await stats(h)).transfers).toMatchObject({ total: 1, failed: 1, files: 0, text: 0 });
  });

  test("a joined room that expires unreported counts as failed", async () => {
    const h = makeApp();
    await h.pair();
    h.clock.t += 121_000;
    h.sweep();
    expect((await stats(h)).transfers.failed).toBe(1);
  });
});

describe("relay and handshake counters", () => {
  test("HTTP chunks are counted once, duplicates not", async () => {
    const h = makeApp();
    const { np, s } = await h.pair();
    const put = () =>
      h.call("PUT", `/v1/rooms/${np}/chunks/0`, { token: s, body: new Uint8Array(300) });
    await put();
    await put();
    expect((await stats(h)).bytes).toMatchObject({ relay: 300, total: 300 });
  });

  test("a plain WRONG_CODE abort is counted once per room", async () => {
    const h = makeApp();
    const { np, s, r } = await h.pair();
    const abort = (token: string) =>
      h.call("POST", `/v1/rooms/${np}/mailbox`, {
        token,
        ...json({ t: "abort", code: "WRONG_CODE" }),
      });
    await abort(s);
    await abort(r);
    await h.call("POST", `/v1/rooms/${np}/mailbox`, {
      token: s,
      ...json({ t: "abort", code: "OTHER" }),
    });
    await h.call("DELETE", `/v1/rooms/${np}`, { token: s });
    const x = await stats(h);
    expect(x.wrongCodesBlocked).toBe(1);
    expect(x.transfers).toMatchObject({ total: 0, failed: 0 });
  });
});

describe("parseSenderReport", () => {
  test("accepts exact bounds", () => {
    expect(
      parseSenderReport({ ...REPORT, bytes: 2 ** 40, durationMs: 604_800_000 }),
    ).not.toBeNull();
    expect(parseSenderReport({ ok: false, extra: 1 })).toEqual({ ok: false });
  });
});

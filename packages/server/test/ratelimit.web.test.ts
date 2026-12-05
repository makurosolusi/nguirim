import { describe, expect, test } from "bun:test";
import { clientIp, ipKey } from "../src/ratelimit.service.ts";
import { LANDING, makeApp } from "./app.harness.ts";

const createFrom = (call: ReturnType<typeof makeApp>["call"], ip: string) =>
  call("POST", "/v1/rooms", { headers: { "cf-connecting-ip": ip } });

describe("rate limit", () => {
  test("11th create within a minute is 429 RATE_LIMITED, refills over time", async () => {
    const { call, clock } = makeApp();
    for (let i = 0; i < 10; i++) {
      expect((await createFrom(call, "203.0.113.5")).status).toBe(201);
    }
    const res = await createFrom(call, "203.0.113.5");
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("RATE_LIMITED");
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await createFrom(call, "203.0.113.6")).status).toBe(201); // other IP unaffected
    clock.t += 7_000; // 10/min refills one token in 6 s
    expect((await createFrom(call, "203.0.113.5")).status).toBe(201);
  });

  test("IPv6 addresses in the same /64 share one bucket", async () => {
    const { call } = makeApp({ rateCreatePerMin: 2 });
    expect((await createFrom(call, "2001:db8:1:2::1")).status).toBe(201);
    expect((await createFrom(call, "2001:db8:1:2:aaaa:bbbb:cccc:dddd")).status).toBe(201);
    expect((await createFrom(call, "2001:db8:1:2::99")).status).toBe(429);
    expect((await createFrom(call, "2001:db8:1:3::1")).status).toBe(201);
  });

  test("a spoofed CF-Connecting-IP from a non-loopback peer cannot dodge the limit", async () => {
    const { call } = makeApp({ rateCreatePerMin: 2 }, "198.51.100.7");
    expect((await createFrom(call, "203.0.113.1")).status).toBe(201);
    expect((await createFrom(call, "203.0.113.2")).status).toBe(201);
    expect((await createFrom(call, "203.0.113.3")).status).toBe(429);
  });

  test("a malformed CF-Connecting-IP falls back to the peer instead of failing", async () => {
    const { call, limiter } = makeApp({ rateCreatePerMin: 2 }, "198.51.100.7");
    for (const bad of ["1:2:3:4:5:6:7:8:9::1", "not-an-ip", "<script>"]) {
      expect([201, 429]).toContain((await createFrom(call, bad)).status);
    }
    expect(limiter.size).toBe(1); // every garbage value landed in the peer's bucket
    const res = await createFrom(call, "1:2:3:4:5:6:7:8:9::1");
    expect(res.status).toBe(429);
  });

  test("sweep drops idle rate-limit buckets", async () => {
    const { call, limiter, clock, sweep } = makeApp();
    await createFrom(call, "203.0.113.5");
    expect(limiter.size).toBe(1);
    clock.t += 61_000;
    sweep();
    expect(limiter.size).toBe(0);
  });

  test("ipKey survives over-long IPv6 input", () => {
    expect(() => ipKey("1:2:3:4:5:6:7:8:9::1")).not.toThrow();
  });

  test("join has its own bucket", async () => {
    const { call } = makeApp({ rateJoinPerMin: 1 });
    const hdr = { "cf-connecting-ip": "198.51.100.1" };
    expect((await call("POST", "/v1/rooms/nope/join", { headers: hdr })).status).toBe(404);
    expect((await call("POST", "/v1/rooms/nope/join", { headers: hdr })).status).toBe(429);
  });

  test("CF-Connecting-IP is trusted only from a loopback peer unless TRUST_CF_HEADER", () => {
    const req = new Request("http://x/", { headers: { "cf-connecting-ip": "203.0.113.9" } });
    expect(clientIp(req, "127.0.0.1", false)).toBe("203.0.113.9");
    expect(clientIp(req, "::1", false)).toBe("203.0.113.9");
    expect(clientIp(req, "198.51.100.7", false)).toBe("198.51.100.7");
    expect(clientIp(req, "198.51.100.7", true)).toBe("203.0.113.9");
  });

  test("ipKey reduces IPv6 to /64 and unwraps IPv4-mapped addresses", () => {
    expect(ipKey("2001:DB8::1")).toBe(ipKey("2001:db8:0:0:ffff::2"));
    expect(ipKey("2001:db8:0:1::1")).not.toBe(ipKey("2001:db8::1"));
    expect(ipKey("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(ipKey("10.0.0.1")).toBe("10.0.0.1");
  });
});

describe("web and health", () => {
  test("GET / serves the landing asset, GET /healthz is 200", async () => {
    const { call } = makeApp();
    const page = await call("GET", "/");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toBe(await LANDING.text());
    const health = await call("GET", "/healthz");
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });
  });

  test("unknown paths are JSON 404s, not landing", async () => {
    const { call } = makeApp();
    const res = await call("GET", "/nothing.js");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("BAD_REQUEST");
    expect((await call("GET", "/v1/rooms/x/unknown", { token: "t" })).status).toBe(404);
  });
});

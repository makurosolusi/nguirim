import { describe, expect, test } from "bun:test";
import { serveOptions } from "../src/app.route.ts";
import { makeApp } from "./app.harness.ts";

const EVIL = "https://evil.example";

describe("origin guard", () => {
  test("foreign Origin on POST /v1/rooms is 403 and creates no room", async () => {
    const { call, store } = makeApp();
    const res = await call("POST", "/v1/rooms", { headers: { origin: EVIL } });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("FORBIDDEN_ORIGIN");
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(store.size).toBe(0);
  });

  test("no Origin passes, same-origin Origin passes", async () => {
    const { call } = makeApp();
    expect((await call("POST", "/v1/rooms")).status).toBe(201);
    const res = await call("POST", "/v1/rooms", { headers: { origin: "http://localhost" } });
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("Origin null is 403 on every method", async () => {
    const { call } = makeApp();
    expect((await call("POST", "/v1/rooms", { headers: { origin: "null" } })).status).toBe(403);
    expect((await call("GET", "/v1/rooms/x/mailbox", { headers: { origin: "null" } })).status).toBe(
      403,
    );
  });

  test("ALLOWED_ORIGINS entry passes", async () => {
    const { call } = makeApp({ allowedOrigins: [EVIL] });
    expect((await call("POST", "/v1/rooms", { headers: { origin: EVIL } })).status).toBe(201);
  });

  test("behind a proxy, forwarded host and proto define same-origin", async () => {
    const { call } = makeApp();
    const fwd = { "x-forwarded-host": "relay.example", "x-forwarded-proto": "https" };
    const ok = await call("POST", "/v1/rooms", {
      headers: { ...fwd, origin: "https://relay.example" },
    });
    expect(ok.status).toBe(201);
    const bad = await call("POST", "/v1/rooms", { headers: { ...fwd, origin: EVIL } });
    expect(bad.status).toBe(403);
    const http = await call("POST", "/v1/rooms", {
      headers: { ...fwd, origin: "http://relay.example" },
    });
    expect(http.status).toBe(403);
  });

  test("landing and healthz ignore Origin", async () => {
    const { call } = makeApp();
    expect((await call("GET", "/", { headers: { origin: EVIL } })).status).toBe(200);
    expect((await call("GET", "/healthz", { headers: { origin: EVIL } })).status).not.toBe(403);
  });
});

describe("origin guard on WebSocket upgrade", () => {
  test("foreign Origin is refused before upgrade, own Origin opens", async () => {
    const h = makeApp();
    h.app.listen({ ...serveOptions(h.config), port: 0, hostname: "127.0.0.1" });
    try {
      const host = `127.0.0.1:${h.app.server?.port}`;
      const created = (await (
        await fetch(`http://${host}/v1/rooms`, { method: "POST" })
      ).json()) as {
        nameplate: string;
        token: string;
      };
      const open = (origin: string) =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(`ws://${host}/v1/rooms/${created.nameplate}/ws`, {
            headers: { authorization: `Bearer ${created.token}`, origin },
          } as never);
          ws.onopen = () => {
            ws.close();
            resolve("open");
          };
          ws.onerror = () => resolve("refused");
        });
      expect(await open(EVIL)).toBe("refused");
      expect(await open(`http://${host}`)).toBe("open");
    } finally {
      h.app.stop(true);
    }
  });
});

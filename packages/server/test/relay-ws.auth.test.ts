import { afterEach, describe, expect, test } from "bun:test";
import { serveOptions } from "../src/app.route.ts";
import { makeApp } from "./app.harness.ts";

const stoppers: (() => void)[] = [];
afterEach(() => {
  for (const stop of stoppers.splice(0)) stop();
});

async function start() {
  const h = makeApp();
  h.app.listen({ ...serveOptions(h.config), port: 0, hostname: "127.0.0.1" });
  stoppers.push(() => h.app.stop(true));
  const room = await h.pair();
  return { base: `127.0.0.1:${h.app.server?.port}`, ...room };
}

/** Upgrade attempt; resolves with the accepted protocol, or the failure. */
function dial(url: string, protocols?: string[], headers?: Record<string, string>) {
  const ws = new WebSocket(url, { protocols, headers } as never);
  return new Promise<{ ok: boolean; protocol: string; ws: WebSocket }>((resolve) => {
    ws.onopen = () => resolve({ ok: true, protocol: ws.protocol, ws });
    ws.onerror = () => resolve({ ok: false, protocol: "", ws });
  });
}

describe("WebSocket auth", () => {
  test("Authorization header alone works and negotiates no subprotocol", async () => {
    const { base, np, s } = await start();
    const res = await dial(`ws://${base}/v1/rooms/${np}/ws`, undefined, {
      authorization: `Bearer ${s}`,
    });
    expect(res.ok).toBe(true);
    expect(res.protocol).toBe("");
    res.ws.close();
  });

  test("subprotocol token works and the 101 echoes exactly nguirim.v1", async () => {
    const { base, np, r } = await start();
    const res = await dial(`ws://${base}/v1/rooms/${np}/ws`, ["nguirim.v1", `bearer.${r}`]);
    expect(res.ok).toBe(true);
    expect(res.protocol).toBe("nguirim.v1");
    res.ws.close();
  });

  test("a token listed first is never echoed", async () => {
    const { base, np, r } = await start();
    const res = await dial(`ws://${base}/v1/rooms/${np}/ws`, [`bearer.${r}`, "nguirim.v1"]);
    expect(res.ok).toBe(true);
    expect(res.protocol).toBe("nguirim.v1");
    res.ws.close();
  });

  test("protocols offered without nguirim.v1 are refused before the upgrade", async () => {
    const { base, np, s } = await start();
    expect((await dial(`ws://${base}/v1/rooms/${np}/ws`, [`bearer.${s}`])).ok).toBe(false);
    const raw = await fetch(`http://${base}/v1/rooms/${np}/ws`, {
      headers: { upgrade: "websocket", "sec-websocket-protocol": `bearer.${s}` },
    });
    expect(raw.status).toBe(400);
    expect(await raw.text()).not.toContain(s);
  });

  test("missing, wrong and query-string tokens give 401", async () => {
    const { base, np, s } = await start();
    const get = (headers: Record<string, string>, query = "") =>
      fetch(`http://${base}/v1/rooms/${np}/ws${query}`, {
        headers: { upgrade: "websocket", ...headers },
      });
    expect((await get({})).status).toBe(401);
    expect((await get({ "sec-websocket-protocol": "nguirim.v1, bearer.nope" })).status).toBe(401);
    expect((await get({ "sec-websocket-protocol": "nguirim.v1" })).status).toBe(401);
    expect((await get({}, `?token=${s}`)).status).toBe(401);
  });

  test("a foreign Origin on the upgrade is refused with 403", async () => {
    const { base, np, s } = await start();
    const res = await fetch(`http://${base}/v1/rooms/${np}/ws`, {
      headers: {
        upgrade: "websocket",
        origin: "https://evil.example",
        "sec-websocket-protocol": `nguirim.v1, bearer.${s}`,
      },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("FORBIDDEN_ORIGIN");
  });

  test("a bad Authorization header wins over a valid subprotocol token", async () => {
    const { base, np, s } = await start();
    const res = await fetch(`http://${base}/v1/rooms/${np}/ws`, {
      headers: {
        upgrade: "websocket",
        authorization: "Bearer wrong",
        "sec-websocket-protocol": `nguirim.v1, bearer.${s}`,
      },
    });
    expect(res.status).toBe(401);
  });

  test("an old CLI upgrade with no Origin and no subprotocol still works", async () => {
    const { base, np, r } = await start();
    const res = await dial(`ws://${base}/v1/rooms/${np}/ws`, undefined, {
      authorization: `Bearer ${r}`,
    });
    expect(res.ok).toBe(true);
    res.ws.close();
  });
});

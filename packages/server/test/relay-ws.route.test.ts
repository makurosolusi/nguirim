import { afterEach, describe, expect, test } from "bun:test";
import { serveOptions } from "../src/app.route.ts";
import type { ServerConfig } from "../src/server.config.ts";
import { makeApp } from "./app.harness.ts";

const stoppers: (() => void)[] = [];
afterEach(() => {
  for (const stop of stoppers.splice(0)) stop();
});

/** Starts the app on an ephemeral port and pairs a room over HTTP. */
async function start(overrides: Partial<ServerConfig> = {}) {
  const h = makeApp({ mailboxPollS: 0.05, ...overrides });
  h.app.listen({ ...serveOptions(h.config), port: 0, hostname: "127.0.0.1" });
  stoppers.push(() => h.app.stop(true));
  const base = `127.0.0.1:${h.app.server?.port}`;
  const created = (await (await fetch(`http://${base}/v1/rooms`, { method: "POST" })).json()) as {
    nameplate: string;
    token: string;
  };
  const joined = (await (
    await fetch(`http://${base}/v1/rooms/${created.nameplate}/join`, { method: "POST" })
  ).json()) as { token: string };
  return { h, base, np: created.nameplate, s: created.token, r: joined.token };
}

/** Opens a WS; `header` uses the Bearer header (Bun client extension), `query` tries `?token=`. */
function connect(base: string, np: string, token: string, via: "header" | "query" = "header") {
  const url = `ws://${base}/v1/rooms/${np}/ws${via === "query" ? `?token=${token}` : ""}`;
  const ws =
    via === "header"
      ? new WebSocket(url, { headers: { authorization: `Bearer ${token}` } } as never)
      : new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const inbox: unknown[] = [];
  const waiters: (() => void)[] = [];
  ws.onmessage = (e) => {
    inbox.push(e.data);
    for (const w of waiters.splice(0)) w();
  };
  const closed = new Promise<CloseEvent>((resolve) => {
    ws.onclose = resolve;
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("websocket failed to open"));
  });
  const next = async (): Promise<unknown> => {
    while (inbox.length === 0) await new Promise<void>((r) => waiters.push(r));
    return inbox.shift();
  };
  return { ws, opened, closed, next, inbox };
}

describe("WebSocket pipe", () => {
  test("forwards sender binary frames to the receiver and ack text frames back", async () => {
    const { base, np, s, r } = await start();
    const sender = connect(base, np, s);
    const receiver = connect(base, np, r);
    await Promise.all([sender.opened, receiver.opened]);

    sender.ws.send(new Uint8Array([1, 2, 3, 4]));
    const frame = (await receiver.next()) as ArrayBuffer;
    expect(new Uint8Array(frame)).toEqual(new Uint8Array([1, 2, 3, 4]));

    receiver.ws.send(JSON.stringify({ t: "ack", offset: 1048576 }));
    expect(JSON.parse((await sender.next()) as string)).toEqual({ t: "ack", offset: 1048576 });
    sender.ws.close();
    receiver.ws.close();
  });

  test("buffers frames while the receiver is away and flushes in order on connect", async () => {
    const { base, np, s, r } = await start();
    const sender = connect(base, np, s);
    await sender.opened;
    sender.ws.send(new Uint8Array([1]));
    sender.ws.send(new Uint8Array([2]));
    await Bun.sleep(50);
    const receiver = connect(base, np, r);
    await receiver.opened;
    expect(new Uint8Array((await receiver.next()) as ArrayBuffer)).toEqual(new Uint8Array([1]));
    expect(new Uint8Array((await receiver.next()) as ArrayBuffer)).toEqual(new Uint8Array([2]));
    sender.ws.close();
    receiver.ws.close();
  });

  test("closes with 4429 when more than 16 MiB queue up for an absent peer", async () => {
    const { base, np, s } = await start();
    const sender = connect(base, np, s);
    await sender.opened;
    const mib = new Uint8Array(1024 * 1024);
    for (let i = 0; i < 17; i++) sender.ws.send(mib);
    const closed = await sender.closed;
    expect(closed.code).toBe(4429);
  });

  test("a reconnect replaces the old socket", async () => {
    const { base, np, s, r } = await start();
    const first = connect(base, np, s);
    await first.opened;
    const second = connect(base, np, s);
    await second.opened;
    expect((await first.closed).code).toBe(4409);
    const receiver = connect(base, np, r);
    await receiver.opened;
    second.ws.send(new Uint8Array([9]));
    expect(new Uint8Array((await receiver.next()) as ArrayBuffer)).toEqual(new Uint8Array([9]));
    second.ws.close();
    receiver.ws.close();
  });

  test("rejects a missing or wrong token before upgrading", async () => {
    const { base, np } = await start();
    const bad = connect(base, np, "wrong");
    await expect(bad.opened).rejects.toThrow();
    const none = await fetch(`http://${base}/v1/rooms/${np}/ws`, {
      headers: {
        upgrade: "websocket",
        connection: "Upgrade",
        "sec-websocket-version": "13",
        "sec-websocket-key": "x3JJHMbDL1EzLkh9GBhXDw==",
      },
    });
    expect(none.status).toBe(401);
    expect(((await none.json()) as { error: string }).error).toBe("UNAUTHORIZED");
  });

  test("?token= in the URL is not accepted as auth", async () => {
    const { base, np, s } = await start();
    const viaQuery = connect(base, np, s, "query");
    await expect(viaQuery.opened).rejects.toThrow();
  });

  test("frames from a replaced socket are ignored", async () => {
    const { base, np, s, r } = await start();
    const old = connect(base, np, s);
    await old.opened;
    const current = connect(base, np, s);
    await current.opened;
    const receiver = connect(base, np, r);
    await receiver.opened;
    old.ws.send(new Uint8Array([1]));
    current.ws.send(new Uint8Array([2]));
    expect(new Uint8Array((await receiver.next()) as ArrayBuffer)).toEqual(new Uint8Array([2]));
    expect(receiver.inbox).toHaveLength(0);
  });

  test("queued frames count against the global budget and are released on DELETE", async () => {
    const { h, base, np, s } = await start();
    const sender = connect(base, np, s);
    await sender.opened;
    sender.ws.send(new Uint8Array(1024));
    await Bun.sleep(50);
    expect(h.store.relayBytesUsed).toBe(1024);
    await fetch(`http://${base}/v1/rooms/${np}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${s}` },
    });
    await sender.closed;
    expect(h.store.relayBytesUsed).toBe(0);
  });

  test("queueing past the global budget closes with 4429", async () => {
    const { base, np, s } = await start({ relayBufferBudgetBytes: 2048 });
    const sender = connect(base, np, s);
    await sender.opened;
    sender.ws.send(new Uint8Array(1500));
    sender.ws.send(new Uint8Array(1500));
    expect((await sender.closed).code).toBe(4429);
  });

  test("an open socket keeps the room alive; DELETE closes it", async () => {
    const { h, base, np, s } = await start();
    const sender = connect(base, np, s);
    await sender.opened;
    h.clock.t += 10 * 60_000;
    h.store.sweep();
    expect(h.store.size).toBe(1);
    await fetch(`http://${base}/v1/rooms/${np}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${s}` },
    });
    expect((await sender.closed).code).toBe(4410);
  });
});

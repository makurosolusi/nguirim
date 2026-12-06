import { expect, test } from "bun:test";
import {
  deleteRoomOnLeave,
  holdWakeLock,
  type LifecycleEnv,
  registerAppServiceWorker,
  roomIsGone,
  swScriptUrl,
} from "../src/app/lifecycle.service.ts";

/** Fake browser: tracks locks, visibility and pagehide listeners. */
function fakeEnv(over: Partial<LifecycleEnv> = {}) {
  let visible = true;
  const vis = new Set<() => void>();
  const hide = new Set<() => void>();
  const requests: { url: string; init?: RequestInit }[] = [];
  const locks = { requested: 0, released: 0 };
  const env: LifecycleEnv = {
    requestWakeLock: async () => {
      locks.requested++;
      return { release: async () => void locks.released++ };
    },
    isVisible: () => visible,
    onVisibilityChange: (fn) => {
      vis.add(fn);
      return () => void vis.delete(fn);
    },
    onPageHide: (fn) => {
      hide.add(fn);
      return () => void hide.delete(fn);
    },
    fetch: async (url: string, init?: RequestInit) => {
      requests.push({ url, init });
      return new Response(null, { status: 204 });
    },
    ...over,
  };
  return {
    env,
    locks,
    requests,
    setVisible(v: boolean) {
      visible = v;
      for (const fn of [...vis]) fn();
    },
    pagehide() {
      for (const fn of [...hide]) fn();
    },
    listeners: () => vis.size + hide.size,
  };
}
const tick = () => Bun.sleep(5);

test("wake lock: taken now, re-taken when the tab is visible again, released on stop", async () => {
  const f = fakeEnv();
  const stop = holdWakeLock(f.env);
  await tick();
  expect(f.locks.requested).toBe(1);
  f.setVisible(false); // browser drops the lock in the background
  f.setVisible(true);
  await tick();
  expect(f.locks.requested).toBe(2);
  stop();
  await tick();
  expect(f.locks.released).toBe(1);
  expect(f.listeners()).toBe(0);
});

test("wake lock is a no-op without the API and survives a denied request", async () => {
  holdWakeLock(fakeEnv({ requestWakeLock: undefined }).env)();
  const f = fakeEnv({
    requestWakeLock: async () => {
      throw new DOMException("denied", "NotAllowedError");
    },
  });
  holdWakeLock(f.env)();
  await tick();
  expect(f.locks.requested).toBe(0);
});

test("pagehide sends a keepalive DELETE with the token; the hook can be removed", async () => {
  const f = fakeEnv();
  const off = deleteRoomOnLeave("/v1/rooms/abc", "tok", f.env);
  f.pagehide();
  expect(f.requests).toHaveLength(1);
  const sent = f.requests[0];
  expect(sent?.url).toBe("/v1/rooms/abc");
  expect(sent?.init).toMatchObject({ method: "DELETE", keepalive: true });
  expect(sent?.init?.headers).toEqual({ authorization: "Bearer tok" });
  off();
  f.pagehide();
  expect(f.requests).toHaveLength(1);
});

test("roomIsGone: 404/410 mean gone; other answers and failures mean alive", async () => {
  const answer = (status: number) =>
    roomIsGone("/x", "t", {
      fetch: async () => new Response(null, { status }),
    });
  expect(await answer(404)).toBe(true);
  expect(await answer(410)).toBe(true);
  expect(await answer(204)).toBe(false);
  expect(await answer(500)).toBe(false);
  const offline = {
    fetch: async () => Promise.reject(new TypeError("offline")),
  };
  expect(await roomIsGone("/x", "t", offline)).toBe(false);
});

test("the SW Trusted Types policy vouches for /app/sw.js only", () => {
  const policies: string[] = [];
  const rules: { createScriptURL(u: string): string }[] = [];
  const tt = {
    createPolicy(name: string, r: { createScriptURL(u: string): string }) {
      policies.push(name);
      rules.push(r);
      return r;
    },
  };
  expect(swScriptUrl(tt)).toBe("/app/sw.js");
  expect(policies).toEqual(["nguirim-sw"]);
  for (const bad of ["/app/sw.js?x", "/sw.js", "https://evil.test/app/sw.js", ""]) {
    expect(() => rules[0]?.createScriptURL(bad), bad).toThrow();
  }
  expect(swScriptUrl(undefined)).toBe("/app/sw.js"); // no Trusted Types: plain string
});

test("registering the SW twice creates the Trusted Types policy once (a second createPolicy throws)", async () => {
  const g = globalThis as Record<string, unknown>;
  const saved = { navigator: g.navigator, trustedTypes: g.trustedTypes };
  const urls: unknown[] = [];
  let policies = 0;
  g.trustedTypes = {
    createPolicy(_: string, rules: { createScriptURL(u: string): string }) {
      if (++policies > 1) throw new TypeError("policy already exists");
      return rules;
    },
  };
  Object.defineProperty(g, "navigator", {
    configurable: true,
    value: { serviceWorker: { register: async (url: unknown) => void urls.push(url) } },
  });
  try {
    await registerAppServiceWorker();
    await registerAppServiceWorker();
    expect(urls).toEqual(["/app/sw.js", "/app/sw.js"]);
    expect(policies).toBe(1);
  } finally {
    Object.defineProperty(g, "navigator", { configurable: true, value: saved.navigator });
    g.trustedTypes = saved.trustedTypes;
  }
});

import { expect, test } from "bun:test";
import {
  holdWakeLock,
  type LifecycleEnv,
  registerAppServiceWorker,
  swScriptUrl,
} from "../src/app/lifecycle.service.ts";

/** Fake browser: tracks locks and visibility listeners. */
function fakeEnv(over: Partial<LifecycleEnv> = {}) {
  let visible = true;
  const vis = new Set<() => void>();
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
    ...over,
  };
  return {
    env,
    locks,
    setVisible(v: boolean) {
      visible = v;
      for (const fn of [...vis]) fn();
    },
    listeners: () => vis.size,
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

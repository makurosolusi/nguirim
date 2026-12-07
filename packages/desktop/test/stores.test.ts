import { expect, test } from "bun:test";
import { addRecent, clearRecent, loadRecent, MAX_RECENT, RECENT_KEY } from "../src/recent.store.ts";
import {
  DEFAULT_SETTINGS,
  type KeyValue,
  loadSettings,
  normalizeRelayUrl,
  SETTINGS_KEY,
  saveSettings,
} from "../src/settings.store.ts";

const memory = (init: Record<string, string> = {}): KeyValue & { data: Map<string, string> } => {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
};

test("settings: defaults with offline off, merge on save, bad values fall back", () => {
  const s = memory();
  expect(loadSettings(s)).toEqual(DEFAULT_SETTINGS);
  expect(DEFAULT_SETTINGS.offline).toBe(false);
  expect(saveSettings(s, { offline: true, downloadDir: "/in" })).toMatchObject({
    offline: true,
    downloadDir: "/in",
    launchAtLogin: false,
  });
  expect(loadSettings(s).offline).toBe(true);
  const bad = memory({
    [SETTINGS_KEY]: JSON.stringify({ offline: "yes", relayUrl: "ftp://x", onboarded: true, x: 1 }),
  });
  expect(loadSettings(bad)).toEqual({ ...DEFAULT_SETTINGS, onboarded: true });
  expect(loadSettings(memory({ [SETTINGS_KEY]: "{oops" }))).toEqual(DEFAULT_SETTINGS);
});

test("relay URL: empty is the default, http(s) only, no credentials, no trailing slash", () => {
  expect(normalizeRelayUrl("  ")).toBe("");
  expect(normalizeRelayUrl(" https://relay.test/ ")).toBe("https://relay.test");
  expect(normalizeRelayUrl("https://relay.test?")).toBeNull();
  expect(normalizeRelayUrl("http://10.0.0.2:8080")).toBe("http://10.0.0.2:8080");
  expect(normalizeRelayUrl("http://localhost:3000/")).toBe("http://localhost:3000");
  expect(normalizeRelayUrl("http://192.168.1.5")).toBe("http://192.168.1.5");
  expect(normalizeRelayUrl("http://relay.test")).toBeNull();
  expect(normalizeRelayUrl("http://8.8.8.8")).toBeNull();
  expect(normalizeRelayUrl("https://relay.test/?x=1")).toBeNull();
  expect(normalizeRelayUrl("https://relay.test/#frag")).toBeNull();
  expect(normalizeRelayUrl("ftp://relay.test")).toBeNull();
  expect(normalizeRelayUrl("https://user:pw@relay.test")).toBeNull();
  expect(normalizeRelayUrl("relay.test")).toBeNull();
});

const entry = (i: number) => ({
  dir: "sent" as const,
  name: `file ${i}`,
  bytes: i,
  fileCount: 1,
  via: "ws",
  at: i,
});

test("recent: newest first, capped at 20, unknown fields such as a code are never stored", () => {
  const s = memory();
  for (let i = 0; i < 25; i++) addRecent(s, entry(i));
  const list = loadRecent(s);
  expect(list).toHaveLength(MAX_RECENT);
  expect(list[0]?.name).toBe("file 24");
  addRecent(s, { ...entry(99), code: "sapi-kuda-kerbau", link: "https://x/#sapi" } as never);
  const raw = s.data.get(RECENT_KEY) ?? "";
  expect(raw).not.toContain("sapi");
  expect(loadRecent(s)[0]).toEqual(entry(99));
  addRecent(s, { ...entry(5), dir: "received", items: ["/in/a", 3 as never] });
  expect(loadRecent(s)[0]?.items).toEqual(["/in/a"]);
});

test("recent: broken storage reads as empty; clear forgets everything", () => {
  expect(loadRecent(memory({ [RECENT_KEY]: "nope" }))).toEqual([]);
  expect(loadRecent(memory({ [RECENT_KEY]: '[{"dir":"sideways"}]' }))).toEqual([]);
  const s = memory();
  addRecent(s, entry(1));
  clearRecent(s);
  expect(loadRecent(s)).toEqual([]);
});

import { expect, test } from "bun:test";
import { bridgeSentence, NO_INTERNET } from "../src/desktop.messages.ts";
import { describeProbe } from "../src/probe.status.ts";
import { recentMeta, timeAgo } from "../src/recent.view.ts";
import { kindOf } from "../src/send.controller.ts";
import { type KeyLike, revealLabel, shortcutFor } from "../src/shortcut.keys.ts";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

test("shortcuts use ⌘ on macOS and Ctrl elsewhere, Shift must match", () => {
  expect(shortcutFor(key("o", { metaKey: true }), true)).toBe("pick-files");
  expect(shortcutFor(key("O", { metaKey: true, shiftKey: true }), true)).toBe("pick-folder");
  expect(shortcutFor(key("o", { ctrlKey: true }), true)).toBeNull();
  expect(shortcutFor(key("o", { ctrlKey: true }), false)).toBe("pick-files");
  expect(shortcutFor(key("1", { ctrlKey: true }), false)).toBe("tab-send");
  expect(shortcutFor(key("2", { metaKey: true }), true)).toBe("tab-receive");
  expect(shortcutFor(key(",", { metaKey: true }), true)).toBe("settings");
  expect(shortcutFor(key("c", { metaKey: true }), true)).toBe("copy-code");
  expect(shortcutFor(key("/", { metaKey: true }), true)).toBe("help");
  expect(shortcutFor(key("w", { metaKey: true }), true)).toBe("hide");
  expect(shortcutFor(key("Escape"), true)).toBe("escape");
  expect(shortcutFor(key("o"), true)).toBeNull();
  expect(shortcutFor(key("o", { metaKey: true, altKey: true }), true)).toBeNull();
});

test("OS labels and file kinds", () => {
  expect(revealLabel(MAC)).toBe("Show in Finder");
  expect(revealLabel(WIN)).toBe("Show in Explorer");
  expect(revealLabel("X11; Linux x86_64")).toBe("Show in folder");
  expect(kindOf("IMG_0001.HEIC")).toBe("image");
  expect(kindOf("clip.mov")).toBe("video");
  expect(kindOf("song.flac")).toBe("audio");
  expect(kindOf("backup.tar.gz")).toBe("archive");
  expect(kindOf("notes.md")).toBe("text");
  expect(kindOf("blob")).toBe("file");
});

test("probe: ready, blocked with the OS's settings path, error; all name the relay fallback", () => {
  expect(describeProbe({ t: "probe", multicast: "ok", listen: "ok" }, MAC).state).toBe("ready");
  const mac = describeProbe({ t: "probe", multicast: "blocked", listen: "ok" }, MAC);
  expect(mac.state).toBe("blocked");
  expect(mac.detail).toContain("System Settings › Privacy & Security › Local Network");
  expect(mac.detail).toContain("relay");
  const win = describeProbe({ t: "probe", multicast: "blocked", listen: "ok" }, WIN);
  expect(win.detail).toContain("Firewall");
  expect(describeProbe({ t: "probe", multicast: "ok", listen: "error" }, MAC).state).toBe("error");
});

test("error sentences: web wording for pairing codes, bridge text otherwise, no-internet line", () => {
  expect(bridgeSentence({ code: "ROOM_EXPIRED", message: "x" }, "receive", false)).toBe(
    "Code expired — ask the sender to send again.",
  );
  expect(bridgeSentence({ code: "WRONG_CODE", message: "x" }, "send", false)).toContain(
    "cancelled for safety",
  );
  expect(bridgeSentence({ code: "NETWORK", message: "x" }, "send", false)).toBe(NO_INTERNET);
  expect(
    bridgeSentence({ code: "NETWORK", message: "Couldn't find the sender." }, "receive", true),
  ).toBe("Couldn't find the sender.");
  expect(bridgeSentence({ code: "BAD_REQUEST", message: "" }, "send", false)).toBe(
    "The transfer failed — try again.",
  );
});

test("recent meta line and relative time", () => {
  const now = 10 * 86_400_000;
  expect(timeAgo(now - 5_000, now)).toBe("just now");
  expect(timeAgo(now - 5 * 60_000, now)).toBe("5 minutes ago");
  expect(timeAgo(now - 86_400_000, now)).toBe("yesterday");
  expect(
    recentMeta({ dir: "received", name: "a", bytes: 2048, fileCount: 3, via: "lan", at: now }, now),
  ).toBe("Received · 3 files · 2.0 KB · Local network · just now");
  expect(
    recentMeta({ dir: "sent", name: "a", bytes: 1, fileCount: 1, via: "", at: now }, now),
  ).toBe("Sent · 1 file · 1 B · just now");
});

import { expect, test } from "bun:test";
import { detectOs } from "../src/scripts/tabs.ts";

test("detectOs picks the install tab from user agent and platform", () => {
  const cases: [ua: string, platform: string, os: ReturnType<typeof detectOs>][] = [
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)", "MacIntel", "macos"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", "iPhone", "macos"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", "windows"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8)", "Linux armv81", "android"],
    ["Mozilla/5.0 (X11; Linux x86_64)", "Linux x86_64", "linux"],
    ["Mozilla/5.0 (X11; CrOS x86_64 15000.0.0)", "", "linux"],
  ];
  for (const [ua, platform, os] of cases) expect(detectOs(ua, platform)).toBe(os);
});

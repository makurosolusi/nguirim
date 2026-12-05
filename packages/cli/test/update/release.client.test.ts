import { describe, expect, test } from "bun:test";
import {
  assetFor,
  compareVersions,
  findSum,
  parseVersion,
} from "../../src/update/release.client.ts";

describe("assetFor", () => {
  test.each([
    ["darwin", "arm64", {}, "nguirim-darwin-arm64.gz"],
    ["darwin", "x64", {}, "nguirim-darwin-x64.gz"],
    ["linux", "x64", {}, "nguirim-linux-x64.gz"],
    ["linux", "arm64", {}, "nguirim-linux-arm64.gz"],
    ["win32", "x64", {}, "nguirim-windows-x64.exe.gz"],
    ["win32", "arm64", {}, "nguirim-windows-arm64.exe.gz"],
    ["android", "arm64", {}, "nguirim-android-arm64.gz"],
    ["linux", "arm64", { TERMUX_VERSION: "0.118" }, "nguirim-android-arm64.gz"],
    ["linux", "x64", { PREFIX: "/data/data/com.termux/files/usr" }, "nguirim-android-x64.gz"],
    ["linux", "x64", { PREFIX: "/usr/local" }, "nguirim-linux-x64.gz"],
  ] as const)("%s/%s %j", (platform, arch, env, expected) => {
    expect(assetFor(platform, arch, env)).toBe(expected);
  });

  test("rejects unsupported platforms", () => {
    expect(() => assetFor("freebsd", "x64", {})).toThrow(/No prebuilt/);
    expect(() => assetFor("linux", "ia32", {})).toThrow(/No prebuilt/);
  });
});

describe("versions", () => {
  test("parseVersion reads the trusted comment strictly", () => {
    expect(parseVersion("nguirim 1.20.3")).toEqual([1, 20, 3]);
    expect(() => parseVersion("nguirim latest")).toThrow(/no valid version/);
    expect(() => parseVersion("other 1.0.0")).toThrow(/no valid version/);
  });

  test("compareVersions is numeric, not lexical", () => {
    expect(compareVersions([0, 10, 0], "0.9.0")).toBeGreaterThan(0);
    expect(compareVersions([0, 1, 0], "0.1.0")).toBe(0);
    expect(compareVersions([0, 1, 0], "0.2.0")).toBeLessThan(0);
    expect(compareVersions([1, 0, 0], "0.99.99")).toBeGreaterThan(0);
  });

  test("a pre-release is lower than its release", () => {
    expect(compareVersions([0, 2, 0], "0.2.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0-rc.1", [0, 2, 0])).toBeLessThan(0);
    expect(compareVersions([0, 2, 0], "0.1.9-rc.1")).toBeGreaterThan(0);
  });

  test("an unparseable version is refused, not treated as old", () => {
    expect(() => compareVersions([0, 2, 0], "abc")).toThrow(/unreadable version/);
    expect(() => compareVersions([0, 2, 0], "1.2")).toThrow(/unreadable version/);
  });
});

describe("findSum", () => {
  const h = "a".repeat(64);
  test("finds exact names only", () => {
    const sums = `${h}  nguirim-linux-x64.gz\n${"b".repeat(64)}  nguirim-linux-x64.gz.xz\n`;
    expect(findSum(sums, "nguirim-linux-x64.gz")).toBe(h);
    expect(findSum(sums, "nguirim-linux")).toBeUndefined();
  });

  test("rejects duplicate entries", () => {
    const sums = `${h}  a.gz\n${"b".repeat(64)}  a.gz\n`;
    expect(() => findSum(sums, "a.gz")).toThrow(/more than once/);
  });
});

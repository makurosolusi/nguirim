import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseCli } from "../../src/cli.args.ts";
import { configPath, DEFAULT_SERVER, resolveServer } from "../../src/cli.config.ts";
import { run } from "../../src/main.ts";
import { createFakeTransport, createTestRuntime, stderrText, stdoutText } from "./cli.harness.ts";

describe("parseCli", () => {
  test("a bare code (one token or three words) means receive", () => {
    expect(parseCli(["sapi-kuda-kerbau"])).toMatchObject({
      command: "receive",
      positionals: ["sapi-kuda-kerbau"],
    });
    expect(parseCli(["sapi", "kuda", "kerbau"])).toMatchObject({
      command: "receive",
      positionals: ["sapi", "kuda", "kerbau"],
    });
  });

  test("explicit receive and send subcommands", () => {
    expect(parseCli(["receive", "sapi", "kuda", "kerbau"])).toMatchObject({
      command: "receive",
      positionals: ["sapi", "kuda", "kerbau"],
    });
    expect(parseCli(["send", "a.txt", "dir"])).toMatchObject({
      command: "send",
      positionals: ["a.txt", "dir"],
    });
  });

  test("bridge is a subcommand that needs no arguments", () => {
    expect(parseCli(["bridge"])).toMatchObject({ command: "bridge", positionals: [] });
    expect(parseCli(["-s", "http://h", "bridge"])).toMatchObject({
      command: "bridge",
      server: "http://h",
    });
  });

  test("flags parse in any position", () => {
    const p = parseCli([
      "send",
      "-q",
      "a",
      "--force",
      "--ask",
      "-c",
      "-t",
      "-o",
      "out",
      "-s",
      "http://h",
    ]);
    expect(p.server).toBe("http://h");
    expect(p.flags).toEqual({
      quiet: true,
      force: true,
      ask: true,
      clipboard: true,
      text: true,
      output: "out",
    });
    expect(parseCli(["--server", "http://h", "sapi"]).server).toBe("http://h");
  });

  test("help and version win; no args shows help", () => {
    expect(parseCli([]).command).toBe("help");
    expect(parseCli(["-h"]).command).toBe("help");
    expect(parseCli(["send", "--help"]).command).toBe("help");
    expect(parseCli(["-v"]).command).toBe("version");
    expect(parseCli(["--version"]).command).toBe("version");
    expect(parseCli(["update"]).command).toBe("update");
  });

  test("unknown option is a usage error (exit 2)", async () => {
    const { rt, cap } = createTestRuntime(createFakeTransport().transport);
    expect(await run(["--bogus"], rt)).toBe(2);
    expect(stderrText(cap)).toMatch(/^nguirim: .*Try nguirim --help .*--\)\.\n$/);
  });
});

describe("main dispatch", () => {
  test("-v prints the version, --help prints usage, update refuses to run under bun", async () => {
    const a = createTestRuntime(createFakeTransport().transport);
    expect(await run(["-v"], a.rt)).toBe(0);
    expect(stdoutText(a.cap)).toMatch(/^\d+\.\d+\.\d+\n$/);
    const b = createTestRuntime(createFakeTransport().transport);
    expect(await run(["--help"], b.rt)).toBe(0);
    expect(stdoutText(b.cap)).toContain("Usage:");
    const c = createTestRuntime(createFakeTransport().transport);
    expect(await run(["update"], c.rt)).toBe(2); // the test process is bun, not the installed binary
    expect(stderrText(c.cap)).toContain("Self-update works only for the installed nguirim binary.");
  });
});

describe("resolveServer", () => {
  const base = { platform: "linux" as const, readFile: async () => null };

  test("defaults to the baked-in server", async () => {
    expect((await resolveServer({ ...base, env: {} })).href).toBe(new URL(DEFAULT_SERVER).href);
  });

  test("precedence: flag, then env, then config file, then default", async () => {
    const readFile = async () => JSON.stringify({ server: "http://from-config" });
    const env = { NGUIRIM_SERVER: "http://from-env" };
    expect((await resolveServer({ ...base, readFile, env, flag: "http://from-flag" })).host).toBe(
      "from-flag",
    );
    expect((await resolveServer({ ...base, readFile, env })).host).toBe("from-env");
    expect((await resolveServer({ ...base, readFile, env: {} })).host).toBe("from-config");
  });

  test("reads the config from the XDG path", async () => {
    const seen: string[] = [];
    await resolveServer({
      platform: "linux",
      env: { XDG_CONFIG_HOME: "/xdg" },
      readFile: async (p) => {
        seen.push(p);
        return null;
      },
    });
    expect(seen).toEqual([join("/xdg", "nguirim", "config.json")]);
  });

  test("config path per platform", () => {
    expect(configPath({ XDG_CONFIG_HOME: "/x" }, "darwin", "/h")).toBe(
      join("/x", "nguirim", "config.json"),
    );
    expect(configPath({}, "linux", "/h")).toBe(join("/h", ".config", "nguirim", "config.json"));
    expect(configPath({ APPDATA: "C:\\Roam" }, "win32", "/h")).toBe(
      join("C:\\Roam", "nguirim", "config.json"),
    );
  });

  test("invalid URL or broken config gives a one-sentence usage error", async () => {
    await expect(resolveServer({ ...base, env: {}, flag: "not a url" })).rejects.toThrow(
      /must be an http\(s\) URL/,
    );
    await expect(resolveServer({ ...base, env: {}, flag: "ftp://x" })).rejects.toThrow(/http\(s\)/);
    await expect(
      resolveServer({ ...base, env: {}, readFile: async () => "{oops" }),
    ).rejects.toThrow(/not valid JSON/);
  });
});

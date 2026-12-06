import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SERVER } from "../../src/cli.config.ts";
import { run } from "../../src/main.ts";
import { createFakeTransport, createTestRuntime, stderrText, stdoutText } from "./cli.harness.ts";

let dir: string;
const file = () => join(dir, "nguirim", "config.json");
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nguirim-cfg-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function cfg(argv: string[], env: Record<string, string> = {}) {
  const { rt, cap } = createTestRuntime(createFakeTransport().transport, {
    env: { XDG_CONFIG_HOME: dir, ...env },
    readFile: async (p) => (existsSync(p) ? readFile(p, "utf8") : null),
  });
  const code = await run(["config", ...argv], rt);
  return { code, out: stdoutText(cap), err: stderrText(cap) };
}

describe("config command", () => {
  test("default server is the owner's relay", () => {
    expect(DEFAULT_SERVER).toBe("https://nguirim.malikkurosaki.com");
  });

  test("set: reachable relay is saved and reported", async () => {
    const srv = Bun.serve({ port: 0, fetch: () => Response.json({ ok: true }) });
    try {
      const url = `http://127.0.0.1:${srv.port}`;
      const r = await cfg(["-s", url]);
      expect(r).toEqual({ code: 0, out: `Saved server ${url} (reachable)\n`, err: "" });
      expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({ server: url });
    } finally {
      await srv.stop(true);
    }
  });

  test("set: unreachable relay is still saved, with a warning", async () => {
    const srv = Bun.serve({ port: 0, fetch: () => new Response("") });
    const url = `http://127.0.0.1:${srv.port}`;
    await srv.stop(true);
    const r = await cfg(["--server", url]);
    expect(r.out).toBe(`Saved server ${url} (warning: not reachable right now)\n`);
    expect(JSON.parse(readFileSync(file(), "utf8")).server).toBe(url);
  });

  test("set keeps other keys; reset removes only server", async () => {
    await cfg(["-s", "http://127.0.0.1:1"]);
    writeFileSync(file(), JSON.stringify({ server: "http://old", theme: "dark" }));
    await cfg(["-s", "http://127.0.0.1:1"]);
    expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({
      server: "http://127.0.0.1:1",
      theme: "dark",
    });
    const r = await cfg(["--reset"]);
    expect(r.out).toBe(`Server reset to default ${DEFAULT_SERVER}\n`);
    expect(JSON.parse(readFileSync(file(), "utf8"))).toEqual({ theme: "dark" });
  });

  test("reset deletes the file when nothing else is left, and works with no file", async () => {
    await cfg(["-s", "http://127.0.0.1:1"]);
    await cfg(["--reset"]);
    expect(existsSync(file())).toBe(false);
    expect((await cfg(["--reset"])).code).toBe(0);
  });

  test("show names the source: default, config file, env", async () => {
    expect((await cfg([])).out).toBe(`Server: ${DEFAULT_SERVER} (from default)\n`);
    await cfg(["-s", "http://127.0.0.1:1"]);
    expect((await cfg([])).out).toBe(`Server: http://127.0.0.1:1 (from config file ${file()})\n`);
    expect((await cfg([], { NGUIRIM_SERVER: "http://env.example" })).out).toBe(
      "Server: http://env.example (from NGUIRIM_SERVER)\n",
    );
  });

  test("invalid URL is a usage error (exit 2) and nothing is written", async () => {
    const r = await cfg(["-s", "ftp://nope"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("http(s) URL");
    expect(existsSync(file())).toBe(false);
  });

  test("help lists config", async () => {
    const { rt, cap } = createTestRuntime(createFakeTransport().transport);
    await run(["-h"], rt);
    expect(stdoutText(cap)).toContain("nguirim config");
  });
});

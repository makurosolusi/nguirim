import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runUpdate, type UpdateDeps } from "../../src/update/update.command.ts";
import { makeKey, sign, type TestKey } from "./minisign.harness.ts";

const ASSET = "nguirim-linux-x64.gz";
const NEW_BIN = "#!/bin/sh\necho new binary\n";
let key: TestKey;
let server: ReturnType<typeof Bun.serve>;
let files: Map<string, string | Uint8Array<ArrayBuffer>>;
let installDir: string;
let exe: string;
let said: string[];

const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

/** Publishes a fake release; `version` goes in the signed trusted comment. */
async function publish(
  version: string,
  opts: { gz?: Uint8Array<ArrayBuffer>; sumFor?: Uint8Array } = {},
) {
  const gz: Uint8Array<ArrayBuffer> = opts.gz ?? Bun.gzipSync(NEW_BIN);
  const sums = `${sha(opts.sumFor ?? gz)}  ${ASSET}\n`;
  files = new Map<string, string | Uint8Array<ArrayBuffer>>([
    ["SHA256SUMS", sums],
    ["SHA256SUMS.minisig", await sign(key, sums, `nguirim ${version}`)],
    [ASSET, gz],
  ]);
}

function deps(over: Partial<UpdateDeps> = {}): UpdateDeps {
  return {
    env: { NGUIRIM_RELEASE_BASE: `http://localhost:${server.port}/dl/` },
    platform: "linux",
    arch: "x64",
    execPath: exe,
    currentVersion: "0.1.0",
    say: async (t) => void said.push(t),
    pubKey: key.pub,
    ...over,
  };
}

beforeAll(async () => {
  key = await makeKey();
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const body = files.get(new URL(req.url).pathname.replace("/dl/", ""));
      return body === undefined ? new Response("nope", { status: 404 }) : new Response(body);
    },
  });
});
afterAll(() => server.stop(true));
beforeEach(() => {
  installDir = mkdtempSync(join(tmpdir(), "nguirim-update-"));
  exe = join(installDir, "nguirim");
  writeFileSync(exe, "OLD");
  said = [];
});

describe("runUpdate", () => {
  test("downloads, verifies and replaces the executable", async () => {
    await publish("0.2.0");
    await runUpdate(deps());
    expect(readFileSync(exe, "utf8")).toBe(NEW_BIN);
    expect(said.join("")).toBe("Updated nguirim 0.1.0 → 0.2.0.\n");
    expect(readdirSync(installDir)).toEqual(["nguirim"]); // temp files cleaned up
  });

  test("same version is a no-op", async () => {
    await publish("0.1.0");
    await runUpdate(deps());
    expect(readFileSync(exe, "utf8")).toBe("OLD");
    expect(said.join("")).toBe("Already up to date (0.1.0).\n");
  });

  test("refuses a downgrade", async () => {
    await publish("0.0.9");
    await runUpdate(deps());
    expect(readFileSync(exe, "utf8")).toBe("OLD");
    expect(said.join("")).toContain("Already up to date");
  });

  test("rejects a binary that does not match the signed checksum", async () => {
    await publish("0.2.0", { gz: Bun.gzipSync("evil"), sumFor: Bun.gzipSync(NEW_BIN) });
    await expect(runUpdate(deps())).rejects.toThrow(/does not match its signed checksum/);
    expect(readFileSync(exe, "utf8")).toBe("OLD");
    expect(readdirSync(installDir)).toEqual(["nguirim"]);
  });

  test("rejects SHA256SUMS signed by another key", async () => {
    await publish("0.2.0");
    await expect(runUpdate(deps({ pubKey: (await makeKey()).pub }))).rejects.toThrow(
      /signature check failed/,
    );
    expect(readFileSync(exe, "utf8")).toBe("OLD");
  });

  test("rejects a forged newer version in the trusted comment", async () => {
    await publish("0.0.1");
    const sig = files.get("SHA256SUMS.minisig") as string;
    files.set("SHA256SUMS.minisig", sig.replace("nguirim 0.0.1", "nguirim 9.0.0"));
    await expect(runUpdate(deps())).rejects.toThrow(/trusted comment was altered/);
  });

  test("reports a missing release file as a network error", async () => {
    files = new Map();
    await expect(runUpdate(deps())).rejects.toThrow(/HTTP 404/);
  });

  test("reports an unreachable host as a network error", async () => {
    const e = deps({ env: { NGUIRIM_RELEASE_BASE: "http://localhost:1/dl" } });
    await expect(runUpdate(e)).rejects.toMatchObject({ code: "NETWORK" });
  });

  test("an unwritable install dir gives a clean error", async () => {
    await publish("0.2.0");
    const gone = join(installDir, "missing", "nguirim");
    await expect(runUpdate(deps({ execPath: gone }))).rejects.toThrow(/Cannot save the download/);
  });

  test("an unreadable current version is refused", async () => {
    await publish("0.2.0");
    await expect(runUpdate(deps({ currentVersion: "dev" }))).rejects.toThrow(/unreadable version/);
    expect(readFileSync(exe, "utf8")).toBe("OLD");
  });

  test("sums and signature from different releases suggest a retry", async () => {
    await publish("0.2.0");
    files.set("SHA256SUMS", `${"c".repeat(64)}  ${ASSET}\n`);
    await expect(runUpdate(deps())).rejects.toThrow(/retry in a minute/);
  });

  test("refuses when running via bun", async () => {
    await publish("0.2.0");
    await expect(runUpdate(deps({ execPath: "/usr/local/bin/bun" }))).rejects.toThrow(
      "Self-update works only for the installed nguirim binary.",
    );
  });

  test("Windows keeps the old exe as .old and uses the .exe.gz asset", async () => {
    const win = "nguirim-windows-x64.exe.gz";
    const gz = Bun.gzipSync(NEW_BIN);
    const sums = `${sha(gz)}  ${win}\n`;
    files = new Map<string, string | Uint8Array<ArrayBuffer>>([
      ["SHA256SUMS", sums],
      ["SHA256SUMS.minisig", await sign(key, sums, "nguirim 0.2.0")],
      [win, gz],
    ]);
    exe = join(installDir, "nguirim.exe");
    writeFileSync(exe, "OLD");
    await runUpdate(deps({ platform: "win32", execPath: exe }));
    expect(readFileSync(exe, "utf8")).toBe(NEW_BIN);
    expect(readFileSync(`${exe}.old`, "utf8")).toBe("OLD");
    expect(existsSync(`${exe}.old`)).toBe(true);
  });
});

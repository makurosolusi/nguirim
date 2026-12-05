import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatSums, writeSums } from "../release.checksums.ts";
import {
  assetName,
  CLI_TARGETS,
  currentTarget,
  parseTargets,
  publishedNames,
  removeStaleSignature,
  SERVER_TARGETS,
  serverTargetFor,
  targetFiles,
} from "../release.targets.ts";
import { buildCurrent, cleanup, tempDir } from "./release.harness.ts";

describe("target mapping", () => {
  test("eight CLI targets with unique asset names", () => {
    const names = CLI_TARGETS.map((t) => assetName("cli", t));
    expect(new Set(names).size).toBe(8);
    expect(names).toContain("nguirim-android-arm64");
    expect(names).toContain("nguirim-windows-x64.exe");
    expect(CLI_TARGETS.find((t) => t.os === "android" && t.arch === "arm64")?.bun).toBe(
      "bun-linux-aarch64-android",
    );
  });

  test("server targets are linux and android x64/arm64 and darwin arm64", () => {
    expect(SERVER_TARGETS.map((t) => assetName("server", t)).sort()).toEqual([
      "nguirim-server-android-arm64",
      "nguirim-server-android-x64",
      "nguirim-server-darwin-arm64",
      "nguirim-server-linux-arm64",
      "nguirim-server-linux-x64",
    ]);
  });

  test("published variants: gz+xz on unix, gz+raw on windows", () => {
    expect(publishedNames("nguirim-linux-x64")).toEqual([
      "nguirim-linux-x64.gz",
      "nguirim-linux-x64.xz",
    ]);
    expect(publishedNames("nguirim-windows-x64.exe")).toEqual([
      "nguirim-windows-x64.exe.gz",
      "nguirim-windows-x64.exe",
    ]);
  });
});

describe("--target selection", () => {
  const id = (ts: { os: string; arch: string }[]) => ts.map((t) => `${t.os}-${t.arch}`);

  test("parses repeated and comma-separated values, deduplicated", () => {
    expect(id(parseTargets(["linux-x64"]))).toEqual(["linux-x64"]);
    expect(id(parseTargets(["linux-x64,darwin-arm64", "linux-x64"]))).toEqual([
      "linux-x64",
      "darwin-arm64",
    ]);
  });

  test("unknown target throws and lists valid ones", () => {
    expect(() => parseTargets(["freebsd-x64"])).toThrow(/unknown target "freebsd-x64".*linux-x64/);
  });

  test("server target exists only where SERVER_TARGETS has one", () => {
    const has = (name: string) => serverTargetFor(parseTargets([name])[0] as never) !== undefined;
    expect(has("linux-arm64")).toBe(true);
    expect(has("darwin-arm64")).toBe(true);
    expect(has("android-arm64")).toBe(true);
    expect(has("darwin-x64")).toBe(false);
    expect(has("windows-x64")).toBe(false);
  });

  test("--raw publishes only the uncompressed binary", () => {
    expect(publishedNames("nguirim-linux-x64", true)).toEqual(["nguirim-linux-x64"]);
    expect(publishedNames("nguirim-windows-x64.exe", true)).toEqual(["nguirim-windows-x64.exe"]);
    expect(publishedNames("nguirim-linux-x64")).toEqual([
      "nguirim-linux-x64.gz",
      "nguirim-linux-x64.xz",
    ]);
  });

  test("per-target clean covers only that target's files", () => {
    const [linux, win] = parseTargets(["linux-x64", "windows-x64"]) as [never, never];
    expect(targetFiles(linux)).toEqual([
      "nguirim-linux-x64",
      "nguirim-linux-x64.gz",
      "nguirim-linux-x64.xz",
      "nguirim-server-linux-x64",
      "nguirim-server-linux-x64.gz",
      "nguirim-server-linux-x64.xz",
    ]);
    expect(targetFiles(win).every((f) => f.startsWith("nguirim-windows-x64.exe"))).toBe(true);
  });
});

describe("stale signature", () => {
  test("is removed when present, no-op otherwise", () => {
    const dir = join(tmpdir(), `nguirim-sig-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    expect(removeStaleSignature(dir)).toBe(false);
    writeFileSync(join(dir, "SHA256SUMS.minisig"), "sig");
    expect(removeStaleSignature(dir)).toBe(true);
    expect(existsSync(join(dir, "SHA256SUMS.minisig"))).toBe(false);
  });
});

describe("SHA256SUMS", () => {
  afterAll(cleanup);

  test("sha256sum format, sorted, no sums/sig files listed", async () => {
    const dir = tempDir("ngsums-");
    writeFileSync(join(dir, "b.gz"), "bee");
    writeFileSync(join(dir, "a.xz"), "ay");
    writeFileSync(join(dir, "SHA256SUMS.minisig"), "sig");
    const text = await writeSums(dir);
    const lines = text.trimEnd().split("\n");
    expect(text.endsWith("\n")).toBe(true);
    expect(lines.map((l) => l.split("  ")[1])).toEqual(["a.xz", "b.gz"]);
    for (const l of lines) expect(l).toMatch(/^[0-9a-f]{64} {2}\S+$/);
    expect(lines[1]?.split("  ")[0]).toBe(
      new Bun.CryptoHasher("sha256").update("bee").digest("hex"),
    );
  });

  test("formatSums sorts by name", () => {
    expect(
      formatSums([
        { name: "z", sha256: "1" },
        { name: "a", sha256: "2" },
      ]),
    ).toBe("2  a\n1  z\n");
  });
});

describe("server binary embeds the landing page", () => {
  test("serves web/index.html at / and /assets/*.css", async () => {
    const t = currentTarget();
    if (!t || !SERVER_TARGETS.includes(t)) return; // no server build on this platform
    const web = tempDir("ngweb-");
    mkdirSync(join(web, "assets"));
    writeFileSync(join(web, "index.html"), "<h1>embedded landing</h1>");
    writeFileSync(join(web, "assets", "site.css"), "body{color:red}");
    const out = tempDir("ngout-");
    await buildCurrent(out, web);
    const port = 20000 + Math.floor(Math.random() * 20000);
    const server = Bun.spawn([join(out, assetName("server", t))], {
      cwd: tmpdir(), // not the repo: nothing but the embedded files can serve the page
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      let res: Response | undefined;
      for (let i = 0; i < 50 && !res; i++) {
        res = await fetch(`http://127.0.0.1:${port}/`).catch(() => undefined);
        if (!res) await Bun.sleep(100);
      }
      expect(await res?.text()).toBe("<h1>embedded landing</h1>");
      const css = await fetch(`http://127.0.0.1:${port}/assets/site.css`);
      expect(css.status).toBe(200);
      expect(css.headers.get("content-type")).toContain("text/css");
      expect(await css.text()).toBe("body{color:red}");
    } finally {
      server.kill();
    }
  }, 60_000);
});

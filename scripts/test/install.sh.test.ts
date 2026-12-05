import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SIG_FILE, SUMS_FILE, writeSums } from "../release.checksums.ts";
import { assetName, currentTarget } from "../release.targets.ts";
import { buildCurrent, cleanup, ROOT, tempDir } from "./release.harness.ts";

const target = currentTarget();
const canRun = Boolean(target) && Boolean(Bun.which("minisign")) && Boolean(Bun.which("xz"));
const cliName = target ? assetName("cli", target) : "";

async function sh(cmd: string[], env: Record<string, string> = {}) {
  const p = Bun.spawn(cmd, { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  return { code: await p.exited, out: stdout + stderr };
}

describe.skipIf(!canRun)("install.sh against a local release", () => {
  const dist = tempDir("ngdist-");
  const keys = tempDir("ngkeys-");
  const pubFile = join(keys, "test.pub");
  let pubkey = "";
  let server: ReturnType<typeof Bun.serve>;

  const install = (env: Record<string, string> = {}) =>
    sh(["sh", join(ROOT, "install.sh")], {
      NGUIRIM_RELEASE_BASE: `http://127.0.0.1:${server.port}`,
      NGUIRIM_INSTALL_DIR: tempDir("nginst-"),
      NGUIRIM_PUBKEY: pubkey,
      ...env,
    });

  beforeAll(async () => {
    const web = tempDir("ngweb-");
    writeFileSync(join(web, "index.html"), "<h1>x</h1>");
    const build = tempDir("ngbuild-");
    await buildCurrent(build, web);
    const raw = join(build, cliName);
    // Fast compression levels: the test checks install logic, not ratios.
    writeFileSync(join(dist, `${cliName}.gz`), Bun.gzipSync(await Bun.file(raw).bytes()));
    const xz = await sh(["sh", "-c", `xz -1 -c "${raw}" > "${join(dist, `${cliName}.xz`)}"`]);
    expect(xz.code).toBe(0);
    await writeSums(dist);

    const gen = await sh([
      "minisign",
      "-G",
      "-W",
      "-f",
      "-p",
      pubFile,
      "-s",
      join(keys, "test.key"),
    ]);
    expect(gen.code).toBe(0);
    pubkey = readFileSync(pubFile, "utf8").split("\n")[1] ?? "";
    const sign = await sh(["bun", join(ROOT, "scripts/sign-release.ts"), dist], {
      NGUIRIM_SIGN_KEY: join(keys, "test.key"),
    });
    expect(sign.code).toBe(0);
    expect(readFileSync(join(dist, SIG_FILE), "utf8")).toContain("trusted comment: nguirim ");

    server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => {
        const file = join(dist, new URL(req.url).pathname.slice(1));
        return existsSync(file)
          ? new Response(Bun.file(file))
          : new Response("nope", { status: 404 });
      },
    });
  }, 120_000);
  afterAll(() => {
    server?.stop(true);
    cleanup();
  });

  test("installs a verified binary that runs -v", async () => {
    const dir = tempDir("nginst-");
    const res = await install({ NGUIRIM_INSTALL_DIR: dir });
    expect(res.out).toContain("Signature OK (nguirim ");
    expect(res.code).toBe(0);
    const run = await sh([join(dir, "nguirim"), "-v"]);
    expect(run.out.trim()).toBe("0.0.0-fixture");
  }, 60_000);

  test("tampered download fails the checksum and installs nothing", async () => {
    const file = join(dist, `${cliName}.xz`);
    const good = await Bun.file(file).bytes();
    const dir = tempDir("nginst-");
    try {
      await Bun.write(file, new Uint8Array([...good, 120]));
      const res = await install({ NGUIRIM_INSTALL_DIR: dir });
      expect(res.code).not.toBe(0);
      expect(res.out).toContain("checksum mismatch");
      expect(existsSync(join(dir, "nguirim"))).toBe(false);
    } finally {
      await Bun.write(file, good);
    }
  }, 60_000);

  test("tampered SHA256SUMS fails the signature check", async () => {
    const file = join(dist, SUMS_FILE);
    const good = readFileSync(file, "utf8");
    try {
      writeFileSync(file, `${good}${"0".repeat(64)}  extra\n`);
      const res = await install();
      expect(res.code).not.toBe(0);
      expect(res.out).toContain("signature of SHA256SUMS is invalid");
    } finally {
      writeFileSync(file, good);
    }
  }, 60_000);

  test("wrong public key fails the signature check", async () => {
    const other = tempDir("ngother-");
    await sh([
      "minisign",
      "-G",
      "-W",
      "-f",
      "-p",
      join(other, "o.pub"),
      "-s",
      join(other, "o.key"),
    ]);
    const wrong = readFileSync(join(other, "o.pub"), "utf8").split("\n")[1] ?? "";
    const res = await install({ NGUIRIM_PUBKEY: wrong });
    expect(res.code).not.toBe(0);
    expect(res.out).toContain("signature of SHA256SUMS is invalid");
  }, 60_000);
});

describe("install.sh", () => {
  test("embedded public key matches keys/nguirim.pub", () => {
    const pub = readFileSync(join(ROOT, "keys/nguirim.pub"), "utf8").split("\n")[1];
    expect(pub).toMatch(/^RW/);
    expect(readFileSync(join(ROOT, "install.sh"), "utf8")).toContain(`DEFAULT_PUBKEY="${pub}"`);
  });

  test("shellcheck is clean", async () => {
    if (!Bun.which("shellcheck")) return; // not installed here; CI runs it via release prep
    const res = await sh(["shellcheck", join(ROOT, "install.sh")]);
    expect(res.out).toBe("");
    expect(res.code).toBe(0);
  });
});

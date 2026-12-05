// Builds the release binaries. `bun scripts/build-binary.ts [--all] [--package] [--out dir]`
//   (default)   current platform CLI + server into dist/
//   --package   also gzip/xz every binary and write SHA256SUMS (signing is separate: sign-release.ts)
//   --all       all CLI targets + server targets, implies --package (fresh dist)
//   --raw       with any of the above: keep plain executables in dist (no .gz/.xz), still write SHA256SUMS
//   --target    <os>-<arch>, repeatable or comma-separated: that CLI + the same-target server;
//               only those targets' files in dist are replaced
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeSums } from "./release.checksums.ts";
import {
  assetName,
  CLI_TARGETS,
  currentTarget,
  type Kind,
  parseTargets,
  publishedNames,
  removeStaleSignature,
  SERVER_TARGETS,
  serverTargetFor,
  type Target,
  targetFiles,
} from "./release.targets.ts";

const ROOT = resolve(import.meta.dir, "..");
/** Directory name the landing page is embedded under; the server reads `web/<path>`. */
const WEB_ASSET_DIR = "web";

const { values: opts } = parseArgs({
  options: {
    all: { type: "boolean", default: false },
    target: { type: "string", multiple: true },
    package: { type: "boolean", default: false },
    raw: { type: "boolean", default: false },
    out: { type: "string" },
    "cli-entry": { type: "string" },
    "server-entry": { type: "string" },
    "web-dir": { type: "string" },
  },
});
const DEFAULT_OUT = join(ROOT, "dist");
const out = resolve(opts.out ?? DEFAULT_OUT);
const cliEntry = resolve(opts["cli-entry"] ?? join(ROOT, "packages/cli/src/main.ts"));
const serverEntry = resolve(opts["server-entry"] ?? join(ROOT, "packages/server/src/main.ts"));
const stage = join(out, ".stage");

async function run(cmd: string[], cwd: string): Promise<{ ok: boolean; log: string }> {
  const p = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  return { ok: (await p.exited) === 0, log: stdout + stderr };
}

/** Compiles one binary; `cwd` matters only for server builds (`--asset=web` is relative to it). */
async function compile(entry: string, t: Target, kind: Kind, cwd: string, extra: string[]) {
  const outfile = join(out, assetName(kind, t));
  const base = ["bun", "build", "--compile", "--minify", `--target=${t.bun}`, entry];
  const build = (flags: string[]) => run([...base, ...flags, `--outfile=${outfile}`], cwd);
  let res = await build(extra);
  // Bytecode needs a CJS entry without top-level await; fall back instead of failing the release.
  if (!res.ok && extra.includes("--bytecode")) {
    console.warn(`  ${assetName(kind, t)}: --bytecode failed, building without it:\n${res.log}`);
    res = await build(extra.filter((f) => f !== "--bytecode"));
  }
  if (!res.ok) throw new Error(`build ${assetName(kind, t)} failed:\n${res.log}`);
  return outfile;
}

/** Builds the landing page (unless `--web-dir`) and stages it as `<stage>/web`. */
async function stageWeb() {
  const dist = opts["web-dir"] ? resolve(opts["web-dir"]) : join(ROOT, "packages/web/dist");
  if (!opts["web-dir"]) {
    const res = await run(["bun", "run", "build:web"], ROOT);
    if (!res.ok) throw new Error(`build:web failed:\n${res.log}`);
  }
  if (!existsSync(join(dist, "index.html"))) throw new Error(`no index.html in ${dist}`);
  cpSync(dist, join(stage, WEB_ASSET_DIR), { recursive: true });
}

async function xzBytes(file: string): Promise<Uint8Array> {
  const p = Bun.spawn(["xz", "-9", "-T0", "-c", file], { stdout: "pipe", stderr: "inherit" });
  const bytes = await new Response(p.stdout).bytes();
  if ((await p.exited) !== 0) throw new Error(`xz failed for ${file}`);
  return bytes;
}

const mb = (n: number) => (n / 1e6).toFixed(1).padStart(7);

/** Writes the published variants of a raw binary and returns a size-table row. */
async function pack(raw: string) {
  const file = join(out, raw);
  const size = Bun.file(file).size;
  const gz = Bun.gzipSync(await Bun.file(file).bytes(), { level: 9 });
  await Bun.write(`${file}.gz`, gz);
  let xz = "      -";
  if (!raw.endsWith(".exe")) {
    const bytes = await xzBytes(file);
    await Bun.write(`${file}.xz`, bytes);
    xz = mb(bytes.length);
    rmSync(file); // unix raw binaries are not published
  }
  return `${raw.padEnd(34)}${mb(size)}${mb(gz.length)}${xz}`;
}

async function main() {
  const all = opts.all;
  const pkg = all || opts.package || opts.raw;
  const picked = parseTargets(opts.target ?? []);
  const cliTargets = all ? CLI_TARGETS : picked.length > 0 ? picked : [currentTarget()];
  const serverTargets = all
    ? SERVER_TARGETS
    : cliTargets.flatMap((t) => (t && serverTargetFor(t)) || []);
  const perTarget = !all && picked.length > 0;
  if (cliTargets.some((t) => !t))
    throw new Error(`unsupported platform ${process.platform}-${process.arch}`);
  if (!existsSync(cliEntry)) throw new Error(`CLI entry not found: ${cliEntry}`);

  // Never wipe an arbitrary directory: only a missing/empty one or the default dist.
  if (!perTarget && existsSync(out) && out !== DEFAULT_OUT && readdirSync(out).length > 0) {
    throw new Error(`refusing to clear non-empty --out ${out}; use an empty or new directory`);
  }
  if (perTarget) {
    // Keep other targets' files: replace only the ones being built.
    for (const t of picked) for (const f of targetFiles(t)) rmSync(join(out, f), { force: true });
  } else {
    rmSync(out, { recursive: true, force: true });
  }
  mkdirSync(out, { recursive: true });
  const version = JSON.parse(readFileSync(join(ROOT, "packages/cli/package.json"), "utf8")).version;
  console.log(
    `nguirim ${version}: ${cliTargets.length} CLI + ${serverTargets.length} server build(s)`,
  );

  const raws: string[] = [];
  for (const t of cliTargets as Target[]) {
    console.log(`cli    ${t.os}-${t.arch}`);
    await compile(cliEntry, t, "cli", ROOT, ["--bytecode"]);
    raws.push(assetName("cli", t));
  }
  if (serverTargets.length > 0) {
    await stageWeb();
    for (const t of serverTargets) {
      console.log(`server ${t.os}-${t.arch}`);
      await compile(serverEntry, t, "server", stage, [`--asset=${WEB_ASSET_DIR}`]);
      raws.push(assetName("server", t));
    }
    rmSync(stage, { recursive: true, force: true });
  } else {
    console.log("server: no server target for the selected target(s), skipped");
  }

  if (!pkg) return;
  const rows: string[] = [];
  for (const raw of raws) {
    if (opts.raw) chmodSync(join(out, raw), 0o755);
    else rows.push(await pack(raw));
  }
  await writeSums(out);
  if (removeStaleSignature(out))
    console.log("removed stale SHA256SUMS.minisig; re-sign with sign-release.ts");
  if (rows.length > 0)
    console.log(`\n${"file".padEnd(34)}    raw MB     gz MB     xz MB\n${rows.join("\n")}`);
  console.log(
    `\nwrote ${out}/SHA256SUMS (${raws.flatMap((r) => publishedNames(r, opts.raw)).length} files); sign it with sign-release.ts`,
  );
}

await main();

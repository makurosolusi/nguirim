// Builds the desktop app. `bun scripts/build-desktop.ts [--target <os-arch>]` (default: this machine)
//   1. compiles the CLI as the Tauri sidecar (src-tauri/binaries/nguirim-cli-<triple>)
//   2. builds the UI into packages/desktop/dist (placeholder page while the UI package has no build)
//   3. `tauri build --bundles ...`, prints installer/.app sizes, fails over budget
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  budgetErrors,
  currentDesktopTarget,
  type DesktopTarget,
  desktopTarget,
  sidecarFile,
} from "./desktop.targets.ts";

const ROOT = resolve(import.meta.dir, "..");
const DESKTOP = join(ROOT, "packages/desktop");
const TAURI = join(DESKTOP, "src-tauri");
/** Pinned: must match the `tauri` crate minor in Cargo.toml. */
const TAURI_CLI = "@tauri-apps/cli@2.13.0";
const PLACEHOLDER_HTML = `<!doctype html><title>nguirim</title><script>window.__TAURI__?.core.invoke("ui_ready")</script>\n`;

const { values } = parseArgs({ options: { target: { type: "string" } } });

async function run(cmd: string[], cwd: string) {
  const p = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await p.exited) !== 0) throw new Error(`failed: ${cmd.join(" ")}`);
}

async function buildSidecar(t: DesktopTarget) {
  const outfile = join(TAURI, "binaries", sidecarFile(t));
  mkdirSync(join(TAURI, "binaries"), { recursive: true });
  const entry = join(ROOT, "packages/cli/src/main.ts");
  const cmd = ["bun", "build", "--compile", "--minify", "--bytecode", `--target=${t.cli.bun}`];
  console.log(`sidecar ${sidecarFile(t)}`);
  await run([...cmd, entry, `--outfile=${outfile}`], ROOT);
}

async function buildUi() {
  const pkg = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8"));
  if (pkg.scripts?.build) return run(["bun", "run", "--cwd", DESKTOP, "build"], ROOT);
  console.log("ui: no build script in packages/desktop, writing a placeholder page");
  mkdirSync(join(DESKTOP, "dist"), { recursive: true });
  await Bun.write(join(DESKTOP, "dist/index.html"), PLACEHOLDER_HTML);
}

function dirBytes(path: string): number {
  const st = statSync(path);
  if (!st.isDirectory()) return st.size;
  return readdirSync(path).reduce((sum, f) => sum + dirBytes(join(path, f)), 0);
}

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

function report(t: DesktopTarget) {
  const bundle = join(TAURI, "target", t.triple, "release/bundle");
  const dir = join(bundle, t.installerDir);
  const installer = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(t.installerExt)) : "";
  if (!installer) throw new Error(`no ${t.installerExt} installer found in ${dir}`);
  const installerBytes = statSync(join(dir, installer)).size;
  console.log(`installer ${installer}: ${mb(installerBytes)} (${installerBytes} B)`);
  let appBytes: number | undefined;
  const app = join(bundle, "macos/nguirim.app");
  if (existsSync(app)) {
    appBytes = dirBytes(app);
    console.log(`app nguirim.app: ${mb(appBytes)} (${appBytes} B)`);
  }
  const errs = budgetErrors(installerBytes, appBytes);
  if (errs.length > 0) throw new Error(`size budget exceeded: ${errs.join("; ")}`);
}

async function main() {
  const t = values.target ? desktopTarget(values.target) : currentDesktopTarget();
  if (!t) throw new Error(`unsupported platform ${process.platform}-${process.arch}`);
  rmSync(join(TAURI, "target", t.triple, "release/bundle"), { recursive: true, force: true });
  await buildSidecar(t);
  await buildUi();
  await run(
    ["bun", "x", TAURI_CLI, "build", "--target", t.triple, "--bundles", t.bundles.join(",")],
    TAURI,
  );
  report(t);
}

await main();

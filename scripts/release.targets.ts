import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";

/** Release targets and asset naming, shared by the build, signing and install tooling. */

export type Os = "darwin" | "linux" | "android" | "windows";
export type Arch = "x64" | "arm64";
export type Kind = "cli" | "server";

export interface Target {
  os: Os;
  arch: Arch;
  /** `--target` value for `bun build --compile`. */
  bun: string;
}

/** Every CLI target (S3: all eight build). */
export const CLI_TARGETS: Target[] = [
  { os: "darwin", arch: "x64", bun: "bun-darwin-x64" },
  { os: "darwin", arch: "arm64", bun: "bun-darwin-arm64" },
  { os: "linux", arch: "x64", bun: "bun-linux-x64" },
  { os: "linux", arch: "arm64", bun: "bun-linux-arm64" },
  { os: "android", arch: "x64", bun: "bun-linux-x64-android" },
  { os: "android", arch: "arm64", bun: "bun-linux-aarch64-android" },
  { os: "windows", arch: "x64", bun: "bun-windows-x64" },
  { os: "windows", arch: "arm64", bun: "bun-windows-arm64" },
];

/** The relay runs on Linux and Android (Termux hosting panels); darwin arm64 is for local use. */
export const SERVER_TARGETS: Target[] = CLI_TARGETS.filter(
  (t) => t.os === "linux" || t.os === "android" || (t.os === "darwin" && t.arch === "arm64"),
);

/** Raw binary file name: `nguirim-linux-x64`, `nguirim-server-linux-x64`, `nguirim-windows-x64.exe`. */
export function assetName(kind: Kind, t: Target): string {
  const base = kind === "cli" ? "nguirim" : "nguirim-server";
  return `${base}-${t.os}-${t.arch}${t.os === "windows" ? ".exe" : ""}`;
}

/** Files published for one raw binary: gz + xz for unix targets, gz + the raw .exe for Windows; `rawOnly` publishes just the raw binary. */
export function publishedNames(raw: string, rawOnly = false): string[] {
  if (rawOnly) return [raw];
  return raw.endsWith(".exe") ? [`${raw}.gz`, raw] : [`${raw}.gz`, `${raw}.xz`];
}

/** The target matching the machine running the build, or undefined when unsupported. */
export function currentTarget(): Target | undefined {
  const os = ({ darwin: "darwin", linux: "linux", win32: "windows" } as Record<string, Os>)[
    process.platform
  ];
  return CLI_TARGETS.find((t) => t.os === os && t.arch === process.arch);
}

/** Resolves `--target` values (repeatable, comma-separated `<os>-<arch>`) to CLI targets; unknown names throw. */
export function parseTargets(values: string[]): Target[] {
  const valid = CLI_TARGETS.map((t) => `${t.os}-${t.arch}`);
  return [
    ...new Set(
      values.flatMap((v) =>
        v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ),
  ].map((name) => {
    const i = valid.indexOf(name);
    if (i < 0) throw new Error(`unknown target "${name}"; valid: ${valid.join(", ")}`);
    return CLI_TARGETS[i] as Target;
  });
}

/** The server target for the same os/arch as `t`, if one is built. */
export function serverTargetFor(t: Target): Target | undefined {
  return SERVER_TARGETS.find((s) => s.os === t.os && s.arch === t.arch);
}

/** Every file a build of `t` may leave in dist (raw, .gz, .xz) for the CLI and the server, if any. */
export function targetFiles(t: Target): string[] {
  const raws = [assetName("cli", t), ...(serverTargetFor(t) ? [assetName("server", t)] : [])];
  return raws.flatMap((r) => [r, `${r}.gz`, `${r}.xz`]);
}

/** Deletes a `SHA256SUMS.minisig` in `dir` that no longer matches rewritten sums; true if one was removed. */
export function removeStaleSignature(dir: string): boolean {
  const sig = join(dir, "SHA256SUMS.minisig");
  if (!existsSync(sig)) return false;
  rmSync(sig);
  return true;
}

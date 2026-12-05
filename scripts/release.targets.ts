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

/** The relay runs on Linux hosts; darwin arm64 is for local use. */
export const SERVER_TARGETS: Target[] = CLI_TARGETS.filter(
  (t) => t.os === "linux" || (t.os === "darwin" && t.arch === "arm64"),
);

/** Raw binary file name: `nguirim-linux-x64`, `nguirim-server-linux-x64`, `nguirim-windows-x64.exe`. */
export function assetName(kind: Kind, t: Target): string {
  const base = kind === "cli" ? "nguirim" : "nguirim-server";
  return `${base}-${t.os}-${t.arch}${t.os === "windows" ? ".exe" : ""}`;
}

/** Files published for one raw binary: gz + xz for unix targets, gz + the raw .exe for Windows. */
export function publishedNames(raw: string): string[] {
  return raw.endsWith(".exe") ? [`${raw}.gz`, raw] : [`${raw}.gz`, `${raw}.xz`];
}

/** The target matching the machine running the build, or undefined when unsupported. */
export function currentTarget(): Target | undefined {
  const os = ({ darwin: "darwin", linux: "linux", win32: "windows" } as Record<string, Os>)[
    process.platform
  ];
  return CLI_TARGETS.find((t) => t.os === os && t.arch === process.arch);
}

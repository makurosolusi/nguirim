import { CLI_TARGETS, type Target } from "./release.targets.ts";

/** Desktop (Tauri) build targets: which CLI target is the sidecar, the Rust triple and the bundles. */

export interface DesktopTarget {
  /** `<os>-<arch>`, the `--target` value. */
  name: string;
  /** Rust target triple; also the sidecar file suffix Tauri requires. */
  triple: string;
  /** `tauri build --bundles` values. */
  bundles: string[];
  /** Installer file extension inside `bundle/<installerDir>/`. */
  installerDir: string;
  installerExt: string;
  /** CLI target compiled as the sidecar. */
  cli: Target;
}

const SPECS = [
  ["darwin-arm64", "aarch64-apple-darwin", ["app", "dmg"], "dmg", ".dmg"],
  ["darwin-x64", "x86_64-apple-darwin", ["app", "dmg"], "dmg", ".dmg"],
  ["windows-x64", "x86_64-pc-windows-msvc", ["nsis"], "nsis", ".exe"],
  ["linux-x64", "x86_64-unknown-linux-gnu", ["deb"], "deb", ".deb"],
] as const;

export const DESKTOP_TARGETS: DesktopTarget[] = SPECS.map(
  ([name, triple, bundles, installerDir, installerExt]) => ({
    name,
    triple,
    bundles: [...bundles],
    installerDir,
    installerExt,
    cli: CLI_TARGETS.find((t) => `${t.os}-${t.arch}` === name) as Target,
  }),
);

/** Size budgets in bytes (plan §5). */
export const MAX_INSTALLER_BYTES = 45_000_000;
export const MAX_APP_BYTES = 100_000_000;

/** Resolves `<os>-<arch>`; unknown or unsupported names throw with the valid list. */
export function desktopTarget(name: string): DesktopTarget {
  const t = DESKTOP_TARGETS.find((d) => d.name === name);
  if (!t) {
    throw new Error(
      `unknown desktop target "${name}"; valid: ${DESKTOP_TARGETS.map((d) => d.name).join(", ")}`,
    );
  }
  return t;
}

/** Desktop target of the machine running the build, or undefined when unsupported. */
export function currentDesktopTarget(): DesktopTarget | undefined {
  const os = process.platform === "win32" ? "windows" : process.platform;
  return DESKTOP_TARGETS.find((d) => d.name === `${os}-${process.arch}`);
}

/** Sidecar file name Tauri expects in `src-tauri/binaries/`: `nguirim-cli-<triple>[.exe]`. */
export function sidecarFile(t: DesktopTarget): string {
  return `nguirim-cli-${t.triple}${t.cli.os === "windows" ? ".exe" : ""}`;
}

/** Size problems for a finished build; empty when within budget. */
export function budgetErrors(installerBytes: number, appBytes: number | undefined): string[] {
  const errs: string[] = [];
  if (installerBytes > MAX_INSTALLER_BYTES)
    errs.push(`installer ${installerBytes} B exceeds ${MAX_INSTALLER_BYTES} B`);
  if (appBytes !== undefined && appBytes > MAX_APP_BYTES)
    errs.push(`.app ${appBytes} B exceeds ${MAX_APP_BYTES} B`);
  return errs;
}

import { describe, expect, test } from "bun:test";
import {
  budgetErrors,
  DESKTOP_TARGETS,
  desktopTarget,
  MAX_APP_BYTES,
  MAX_INSTALLER_BYTES,
  sidecarFile,
} from "./desktop.targets.ts";

describe("desktop targets", () => {
  test("maps os-arch to the Rust triple and the matching Bun target", () => {
    const t = desktopTarget("darwin-arm64");
    expect(t.triple).toBe("aarch64-apple-darwin");
    expect(t.cli.bun).toBe("bun-darwin-arm64");
    expect(t.bundles).toEqual(["app", "dmg"]);
    expect(desktopTarget("linux-x64").bundles).toEqual(["deb"]);
  });

  test("every target resolves a CLI sidecar target", () => {
    for (const t of DESKTOP_TARGETS) expect(t.cli.bun).toStartWith("bun-");
  });

  test("sidecar names carry the triple and .exe on Windows only", () => {
    expect(sidecarFile(desktopTarget("darwin-x64"))).toBe("nguirim-cli-x86_64-apple-darwin");
    expect(sidecarFile(desktopTarget("windows-x64"))).toBe(
      "nguirim-cli-x86_64-pc-windows-msvc.exe",
    );
  });

  test("unknown targets throw and list the valid ones", () => {
    expect(() => desktopTarget("darwin-riscv")).toThrow(/valid: darwin-arm64/);
  });

  test("budget flags oversize installer and app, passes the limits", () => {
    expect(budgetErrors(MAX_INSTALLER_BYTES, MAX_APP_BYTES)).toEqual([]);
    expect(budgetErrors(MAX_INSTALLER_BYTES + 1, undefined)).toHaveLength(1);
    expect(budgetErrors(1, MAX_APP_BYTES + 1)[0]).toContain(".app");
  });
});

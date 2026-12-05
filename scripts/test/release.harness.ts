import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "../..");
const FIXTURE_CLI = join(import.meta.dir, "fixture-cli.ts");
const dirs: string[] = [];

/** Creates a temp dir that `cleanup()` removes. */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

export function cleanup(): void {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** Runs build-binary.ts for the current platform with the fixture CLI and a given landing dir. */
export async function buildCurrent(out: string, webDir: string, extra: string[] = []) {
  const p = Bun.spawn(
    [
      "bun",
      join(ROOT, "scripts/build-binary.ts"),
      "--out",
      out,
      "--cli-entry",
      FIXTURE_CLI,
      "--web-dir",
      webDir,
      ...extra,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [log, err] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  if ((await p.exited) !== 0) throw new Error(`build-binary failed:\n${log}${err}`);
}

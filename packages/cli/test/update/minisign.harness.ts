import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface TestKey {
  dir: string;
  pubFile: string;
  secFile: string;
  /** Contents of the public key file. */
  pub: string;
}

/** Runs the real `minisign` CLI; throws with its stderr on failure. */
function minisign(args: string[]): void {
  const p = Bun.spawnSync(["minisign", ...args]);
  if (p.exitCode !== 0) throw new Error(`minisign ${args[0]} failed: ${p.stderr.toString()}`);
}

/** A throwaway passwordless key pair in a fresh temp dir. */
export async function makeKey(): Promise<TestKey> {
  const dir = mkdtempSync(join(tmpdir(), "nguirim-minisign-"));
  const pubFile = join(dir, "k.pub");
  const secFile = join(dir, "k.key");
  minisign(["-G", "-W", "-f", "-p", pubFile, "-s", secFile]);
  return { dir, pubFile, secFile, pub: await Bun.file(pubFile).text() };
}

/** Signs `content` with `key`; `legacy` produces an `Ed` (non-prehashed) signature. */
export async function sign(
  key: TestKey,
  content: string,
  trusted: string,
  legacy = false,
): Promise<string> {
  const msg = join(key.dir, "SHA256SUMS");
  const sig = join(key.dir, "SHA256SUMS.minisig");
  await Bun.write(msg, content);
  minisign([
    "-S",
    ...(legacy ? ["-l"] : []),
    "-s",
    key.secFile,
    "-t",
    trusted,
    "-m",
    msg,
    "-x",
    sig,
  ]);
  return Bun.file(sig).text();
}

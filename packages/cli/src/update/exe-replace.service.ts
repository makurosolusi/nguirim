import { chmod, rename, rm } from "node:fs/promises";

export interface ReplaceFs {
  rename: typeof rename;
  rm: typeof rm;
  chmod: typeof chmod;
}
const REAL_FS: ReplaceFs = { rename, rm, chmod };
const EXEC_MODE = 0o755;

/**
 * Atomically swaps `newPath` in for the running executable at `execPath`.
 * POSIX: rename over it. Windows cannot overwrite a running exe but can rename it,
 * so it is moved to `<exe>.old` first (removed by cleanupOldExecutable on a later start).
 */
export async function replaceExecutable(
  execPath: string,
  newPath: string,
  platform: NodeJS.Platform,
  fs: ReplaceFs = REAL_FS,
): Promise<void> {
  if (platform !== "win32") {
    await fs.chmod(newPath, EXEC_MODE);
    await fs.rename(newPath, execPath);
    return;
  }
  const old = `${execPath}.old`;
  await fs.rm(old, { force: true }); // a previous .old may exist; a locked one makes this throw
  await fs.rename(execPath, old);
  try {
    await fs.rename(newPath, execPath);
  } catch (cause) {
    await fs.rename(old, execPath); // put the working exe back
    throw cause;
  }
}

/** Removes a leftover `<exe>.old` from a Windows update; best effort, never throws. */
export async function cleanupOldExecutable(
  execPath: string,
  fs: ReplaceFs = REAL_FS,
): Promise<void> {
  // The old exe can still be locked by another running nguirim; the next start retries.
  await fs.rm(`${execPath}.old`, { force: true }).catch(() => undefined);
}

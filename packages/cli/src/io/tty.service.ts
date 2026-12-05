import { open } from "node:fs/promises";
import { usageError } from "./exit.service.ts";

const TTY_PATH_POSIX = "/dev/tty";
const TTY_PATH_WINDOWS = "CONIN$";
const MAX_LINE = 256;

/** Reads one line from the controlling terminal, independent of stdin/stdout redirection. */
export async function readTtyLine(
  platform: NodeJS.Platform = process.platform,
  signal?: AbortSignal,
): Promise<string> {
  let fh: Awaited<ReturnType<typeof open>>;
  try {
    fh = await open(platform === "win32" ? TTY_PATH_WINDOWS : TTY_PATH_POSIX, "r");
  } catch {
    throw usageError("No terminal to ask on — run again without --ask.");
  }
  const onAbort = () => void fh.close();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const buf = new Uint8Array(MAX_LINE);
    const { bytesRead } = await fh.read(buf, 0, MAX_LINE, null);
    return new TextDecoder().decode(buf.subarray(0, bytesRead)).split("\n")[0] ?? "";
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await fh.close().catch(() => undefined); // may already be closed by abort
  }
}

/** Prints `question` and returns true unless the answer starts with n/N (empty = yes). */
export async function askYesNo(
  question: string,
  write: (s: string) => void,
  readLine: () => Promise<string>,
): Promise<boolean> {
  write(question);
  const answer = (await readLine()).trim().toLowerCase();
  return !answer.startsWith("n");
}

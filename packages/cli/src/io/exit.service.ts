import { CodeError, ERROR_INFO, ErrorCode, EXIT_NETWORK } from "@nguirim/shared";

/** Exit code for a run stopped by Ctrl-C (128 + SIGINT). */
export const EXIT_INTERRUPTED = 130;
const EXIT_GENERIC = 1;
const EXIT_USAGE = 2;

// C0, DEL and C1 controls.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const CONTROL_EXCEPT_NL_TAB = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** Removes C0/C1 control characters (all of them, newline and tab included). */
export function stripControl(text: string): string {
  return text.replace(CONTROL_CHARS, "");
}

/** Removes C0/C1 control characters except newline and tab; for text printed to a terminal. */
export function stripTerminalControl(text: string): string {
  return text.replace(CONTROL_EXCEPT_NL_TAB, "");
}

/** User-facing failure: one sentence with the fix; `code` picks the exit code. */
export class CliError extends Error {
  readonly code: ErrorCode | "NETWORK";
  constructor(code: ErrorCode | "NETWORK", message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CliError";
    this.code = code;
  }
}

/** Usage mistake (exit 2). */
export function usageError(message: string): CliError {
  return new CliError(ErrorCode.BAD_REQUEST, message);
}

function codeOf(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** Maps any thrown value to the exit code and the one-sentence message to print. */
export function describeError(err: unknown): { exit: number; message: string } {
  const message = stripControl(err instanceof Error ? err.message : String(err));
  if (err instanceof CodeError) return { exit: EXIT_USAGE, message };
  const code = codeOf(err);
  if (code === "NETWORK") return { exit: EXIT_NETWORK, message };
  if (code !== undefined && Object.hasOwn(ERROR_INFO, code))
    return { exit: ERROR_INFO[code as ErrorCode].exit, message };
  const path = stripControl(String((err as { path?: unknown } | null)?.path ?? ""));
  if (code === "ENOENT")
    return { exit: EXIT_USAGE, message: `Cannot find ${path || "that file"}.` };
  if (code === "EACCES" || code === "EPERM")
    return { exit: EXIT_GENERIC, message: `Permission denied${path ? `: ${path}` : ""}.` };
  return { exit: EXIT_GENERIC, message: `Unexpected error: ${message}` };
}

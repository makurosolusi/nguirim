import { ErrorCode } from "@nguirim/shared";
import { CliError } from "./exit.service.ts";

export interface Clipboard {
  read(signal?: AbortSignal): Promise<string>;
  write(text: string, signal?: AbortSignal): Promise<void>;
}

/** Commands that read and write the system clipboard (text goes through stdin/stdout). */
export interface ClipboardTools {
  read: string[];
  write: string[];
}

type Env = Record<string, string | undefined>;
type Which = (bin: string) => string | null;

const PS = ["powershell", "-NoProfile", "-Command"];
const UTF8_OUT = "[Console]::OutputEncoding=[Text.Encoding]::UTF8;";
const UTF8_IN = "[Console]::InputEncoding=[Text.Encoding]::UTF8;";

function isTermux(env: Env): boolean {
  return env.TERMUX_VERSION !== undefined || (env.PREFIX ?? "").includes("com.termux");
}

function missing(message: string): CliError {
  return new CliError(ErrorCode.BAD_REQUEST, message);
}

/** Tool failure (exit 1): the tool's first stderr line, or a hint about the display session. */
async function toolFailed(action: string, stderr: ReadableStream<Uint8Array>): Promise<CliError> {
  const first = (await new Response(stderr).text()).trim().split("\n")[0] ?? "";
  const why = first ? `: ${first}` : " — is a display session running?";
  return new CliError(ErrorCode.INTERNAL, `Could not ${action} the clipboard${why}`);
}

/** Picks the clipboard commands for this platform; throws a one-sentence install hint if none exist. */
export function pickClipboardTools(
  platform: NodeJS.Platform,
  env: Env,
  which: Which,
): ClipboardTools {
  if (isTermux(env)) {
    if (!which("termux-clipboard-get") || !which("termux-clipboard-set"))
      throw missing("Install Termux:API (pkg install termux-api) to use the clipboard.");
    return { read: ["termux-clipboard-get"], write: ["termux-clipboard-set"] };
  }
  if (platform === "darwin") return { read: ["pbpaste"], write: ["pbcopy"] };
  if (platform === "win32")
    return {
      read: [...PS, `${UTF8_OUT} Get-Clipboard -Raw`],
      write: [...PS, `${UTF8_IN} Set-Clipboard -Value ([Console]::In.ReadToEnd())`],
    };
  if (env.WAYLAND_DISPLAY && which("wl-copy") && which("wl-paste"))
    return { read: ["wl-paste", "--no-newline"], write: ["wl-copy"] };
  if (which("xclip"))
    return {
      read: ["xclip", "-selection", "clipboard", "-o"],
      write: ["xclip", "-selection", "clipboard", "-i"],
    };
  if (which("xsel"))
    return { read: ["xsel", "--clipboard", "--output"], write: ["xsel", "--clipboard", "--input"] };
  throw missing(
    "Install wl-clipboard or xclip (e.g. sudo apt install wl-clipboard) to use the clipboard.",
  );
}

/** Clipboard backed by the platform tools; the tool lookup happens on first use. */
export function createClipboard(
  platform: NodeJS.Platform = process.platform,
  env: Env = process.env,
  which: Which = Bun.which,
): Clipboard {
  return {
    async read(signal) {
      const proc = Bun.spawn(pickClipboardTools(platform, env, which).read, {
        stdout: "pipe",
        stderr: "pipe",
        signal,
      });
      const text = await new Response(proc.stdout).text();
      if ((await proc.exited) !== 0) throw await toolFailed("read", proc.stderr);
      return platform === "win32" ? text.replace(/\r?\n$/, "") : text;
    },
    async write(text, signal) {
      // stderr is read only after a failed exit: xclip/wl-copy fork a daemon that keeps the pipe open.
      const proc = Bun.spawn(pickClipboardTools(platform, env, which).write, {
        stdin: new Blob([text]),
        stdout: "ignore",
        stderr: "pipe",
        signal,
      });
      if ((await proc.exited) !== 0) throw await toolFailed("write to", proc.stderr);
    },
  };
}

import { ErrorCode } from "@nguirim/shared";
import { CliError } from "./exit.service.ts";

export interface Clipboard {
  read(): Promise<string>;
  write(text: string): Promise<void>;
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
  if (which("wl-copy") && which("wl-paste"))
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
    async read() {
      const proc = Bun.spawn(pickClipboardTools(platform, env, which).read, {
        stdout: "pipe",
        stderr: "ignore",
      });
      const text = await new Response(proc.stdout).text();
      if ((await proc.exited) !== 0) throw missing("Could not read the clipboard.");
      return platform === "win32" ? text.replace(/\r?\n$/, "") : text;
    },
    async write(text) {
      const proc = Bun.spawn(pickClipboardTools(platform, env, which).write, {
        stdin: new Blob([text]),
        stdout: "ignore",
        stderr: "ignore",
      });
      if ((await proc.exited) !== 0) throw missing("Could not write to the clipboard.");
    },
  };
}

import { parseArgs } from "node:util";
import { usageError } from "./io/exit.service.ts";
import type { CommandFlags } from "./io/runtime.types.ts";

export type Command = "send" | "receive" | "update" | "config" | "bridge" | "help" | "version";

export interface ParsedArgs {
  command: Command;
  /** Paths (send), text words (send -t) or code words (receive). */
  positionals: string[];
  server?: string;
  reset: boolean;
  flags: CommandFlags;
}

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
  server: { type: "string", short: "s" },
  quiet: { type: "boolean", short: "q" },
  force: { type: "boolean" },
  reset: { type: "boolean" },
  ask: { type: "boolean" },
  clipboard: { type: "boolean", short: "c" },
  text: { type: "boolean", short: "t" },
  output: { type: "string", short: "o" },
} as const;

/** An argument that starts with "-" and contains a space is text, not a flag: it and the rest are positional. */
function dashText(argv: string[]): string[] {
  const i = argv.findIndex((a) => a.startsWith("-") && /\s/.test(a));
  return i < 0 || argv.slice(0, i).includes("--")
    ? argv
    : [...argv.slice(0, i), "--", ...argv.slice(i)];
}

const SUBCOMMANDS = new Set<string>(["send", "receive", "update", "config", "bridge"]);

/** Parses argv (without runtime/script); a bare code (one or three words) means receive. */
export function parseCli(argv: string[]): ParsedArgs {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({
      args: dashText(argv),
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    });
  } catch (cause) {
    throw usageError(
      `${(cause as Error).message.split(".")[0]}. Try nguirim --help (text starting with "-" goes after --).`,
    );
  }
  const { values, positionals } = parsed;
  const first = positionals[0];
  const sub = first !== undefined && SUBCOMMANDS.has(first) ? (first as Command) : undefined;
  const rest = sub ? positionals.slice(1) : positionals;
  let command: Command = sub ?? "receive";
  if (values.help || (!sub && rest.length === 0 && !values.version)) command = "help";
  else if (values.version) command = "version";
  return {
    command,
    positionals: rest,
    server: values.server,
    reset: values.reset ?? false,
    flags: {
      quiet: values.quiet ?? false,
      force: values.force ?? false,
      ask: values.ask ?? false,
      clipboard: values.clipboard ?? false,
      text: values.text ?? false,
      output: values.output,
    },
  };
}

import { homedir } from "node:os";
import { join } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import { CliError, usageError } from "./io/exit.service.ts";

/** Server used when nothing overrides it. */
export const DEFAULT_SERVER = "https://nguirim.com";

type Env = Record<string, string | undefined>;

/** Location of the optional config file (`$XDG_CONFIG_HOME`, `%APPDATA%` on Windows). */
export function configPath(env: Env, platform: NodeJS.Platform, home: string = homedir()): string {
  const base =
    platform === "win32"
      ? (env.APPDATA ?? join(home, "AppData", "Roaming"))
      : (env.XDG_CONFIG_HOME ?? join(home, ".config"));
  return join(base, "nguirim", "config.json");
}

function toUrl(value: string, source: string): URL {
  if (URL.canParse(value)) {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  }
  throw usageError(`The server from ${source} must be an http(s) URL like ${DEFAULT_SERVER}.`);
}

/** Server precedence: `-s` flag, NGUIRIM_SERVER, config file, default. */
export async function resolveServer(opts: {
  flag?: string;
  env: Env;
  platform: NodeJS.Platform;
  readFile(path: string): Promise<string | null>;
}): Promise<URL> {
  if (opts.flag) return toUrl(opts.flag, "-s");
  if (opts.env.NGUIRIM_SERVER) return toUrl(opts.env.NGUIRIM_SERVER, "NGUIRIM_SERVER");
  const path = configPath(opts.env, opts.platform);
  const raw = await opts.readFile(path);
  if (raw === null) return new URL(DEFAULT_SERVER);
  let server: unknown;
  try {
    server = (JSON.parse(raw) as { server?: unknown }).server;
  } catch (cause) {
    throw new CliError(ErrorCode.BAD_REQUEST, `${path} is not valid JSON — fix or delete it.`, {
      cause,
    });
  }
  return typeof server === "string" ? toUrl(server, path) : new URL(DEFAULT_SERVER);
}

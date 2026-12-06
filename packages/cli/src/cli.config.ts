import { homedir } from "node:os";
import { join } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import { CliError, usageError } from "./io/exit.service.ts";

/** Server used when nothing overrides it. */
export const DEFAULT_SERVER = "https://nguirim.malikkurosaki.com";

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

interface ResolveOpts {
  flag?: string;
  env: Env;
  platform: NodeJS.Platform;
  readFile(path: string): Promise<string | null>;
}

/** Validates an http(s) URL typed by the user; `source` names it in the error. */
export const parseServerUrl = toUrl;

/** Server precedence: `-s` flag, NGUIRIM_SERVER, config file, default; also says which one won. */
export async function resolveServerSource(
  opts: ResolveOpts,
): Promise<{ url: URL; source: string }> {
  if (opts.flag) return { url: toUrl(opts.flag, "-s"), source: "-s" };
  if (opts.env.NGUIRIM_SERVER)
    return {
      url: toUrl(opts.env.NGUIRIM_SERVER, "NGUIRIM_SERVER"),
      source: "NGUIRIM_SERVER",
    };
  const path = configPath(opts.env, opts.platform);
  const raw = await opts.readFile(path);
  const fallback = { url: new URL(DEFAULT_SERVER), source: "default" };
  if (raw === null) return fallback;
  let server: unknown;
  try {
    server = (JSON.parse(raw) as { server?: unknown }).server;
  } catch (cause) {
    throw new CliError(ErrorCode.BAD_REQUEST, `${path} is not valid JSON — fix or delete it.`, {
      cause,
    });
  }
  return typeof server === "string"
    ? { url: toUrl(server, path), source: `config file ${path}` }
    : fallback;
}

/** The server in effect. */
export async function resolveServer(opts: ResolveOpts): Promise<URL> {
  return (await resolveServerSource(opts)).url;
}

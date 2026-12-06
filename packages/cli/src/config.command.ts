import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import type { ParsedArgs } from "./cli.args.ts";
import { configPath, DEFAULT_SERVER, parseServerUrl, resolveServerSource } from "./cli.config.ts";
import { CliError, usageError } from "./io/exit.service.ts";
import type { Runtime } from "./io/runtime.types.ts";

/** How long `config -s` waits for the relay's /healthz before saving anyway. */
const HEALTH_TIMEOUT_MS = 5000;

async function isReachable(server: string): Promise<boolean> {
  try {
    const res = await fetch(`${server}/healthz`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    // Unreachable is an expected answer here, reported as a warning, not an error.
    return false;
  }
}

async function readConfig(rt: Runtime, path: string): Promise<Record<string, unknown>> {
  const raw = await rt.readFile(path);
  if (raw === null) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data === "object" && data !== null && !Array.isArray(data))
      return data as Record<string, unknown>;
  } catch (cause) {
    throw new CliError(ErrorCode.BAD_REQUEST, `${path} is not valid JSON — fix or delete it.`, {
      cause,
    });
  }
  throw new CliError(ErrorCode.BAD_REQUEST, `${path} must hold a JSON object — fix or delete it.`);
}

/** Atomic write: temp file in the same folder, then rename over the target. */
async function saveConfig(path: string, data: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`);
  await rename(tmp, path);
}

/** `nguirim config`: save (`-s`), show (no flag) or reset (`--reset`) the relay server. */
export async function runConfig(args: ParsedArgs, rt: Runtime): Promise<void> {
  const path = configPath(rt.env, rt.platform);
  if (args.reset) {
    const { server: _removed, ...rest } = await readConfig(rt, path);
    if (Object.keys(rest).length === 0) await rm(path, { force: true });
    else await saveConfig(path, rest);
    await rt.out.write(`Server reset to default ${DEFAULT_SERVER}\n`);
  } else if (args.server) {
    const url = parseServerUrl(args.server, "-s");
    const data = await readConfig(rt, path);
    const server = url.href.replace(/\/$/, "");
    const note = (await isReachable(server)) ? "reachable" : "warning: not reachable right now";
    await saveConfig(path, { ...data, server });
    await rt.out.write(`Saved server ${server} (${note})\n`);
  } else {
    if (args.positionals.length > 0)
      throw usageError("config takes no arguments. Try nguirim --help.");
    const { url, source } = await resolveServerSource({
      env: rt.env,
      platform: rt.platform,
      readFile: rt.readFile,
    });
    await rt.out.write(`Server: ${url.href.replace(/\/$/, "")} (from ${source})\n`);
  }
}

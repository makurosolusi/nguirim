import { ErrorCode } from "@nguirim/shared";
import { CliError } from "../io/exit.service.ts";

/** Latest-release download base; `NGUIRIM_RELEASE_BASE` overrides it (local testing). */
export const RELEASE_BASE = "https://github.com/makurosolusi/nguirim/releases/latest/download";
export const SUMS_FILE = "SHA256SUMS";
export const SIG_FILE = "SHA256SUMS.minisig";
/** SHA256SUMS and its signature are a few hundred bytes; anything larger is not ours. */
const MAX_META_BYTES = 64 * 1024;

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "darwin",
  linux: "linux",
  android: "android",
  win32: "windows",
};
const ARCH_NAMES: Record<string, string> = { x64: "x64", arm64: "arm64" };

/** Published asset (the gzip) for this machine, e.g. `nguirim-linux-x64.gz`, `nguirim-windows-x64.exe.gz`. */
export function assetFor(
  platform: NodeJS.Platform,
  arch: string,
  env: Record<string, string | undefined>,
): string {
  const termux = env.TERMUX_VERSION !== undefined || (env.PREFIX ?? "").includes("com.termux");
  const os = platform === "linux" && termux ? "android" : OS_NAMES[platform];
  const a = ARCH_NAMES[arch];
  if (!os || !a)
    throw new CliError(
      ErrorCode.BAD_REQUEST,
      `No prebuilt nguirim for ${platform}/${arch}; build from source instead.`,
    );
  return `nguirim-${os}-${a}${os === "windows" ? ".exe" : ""}.gz`;
}

/** Version from a trusted comment `nguirim X.Y.Z`, as numbers. */
export function parseVersion(trusted: string): number[] {
  const m = /^nguirim (\d+)\.(\d+)\.(\d+)$/.exec(trusted.trim());
  if (!m)
    throw new CliError(
      ErrorCode.BAD_REQUEST,
      "The release signature carries no valid version; try again later.",
    );
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Splits `X.Y.Z[-pre]` into numbers and the pre-release tag; throws on anything else. */
function splitVersion(v: string | number[]): { nums: number[]; pre: string } {
  if (Array.isArray(v)) return { nums: v, pre: "" };
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim());
  if (!m)
    throw new CliError(
      ErrorCode.BAD_REQUEST,
      `This nguirim reports an unreadable version ("${v}"); reinstall with install.sh.`,
    );
  return { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? "" };
}

/** Compares versions: negative, 0, positive. A pre-release is lower than its release. */
export function compareVersions(a: string | number[], b: string | number[]): number {
  const [x, y] = [splitVersion(a), splitVersion(b)];
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === "") return 1;
  if (y.pre === "") return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** SHA-256 hex for `name` in `sha256sum` formatted text; undefined if absent, throws if listed twice. */
export function findSum(sums: string, name: string): string | undefined {
  const found: string[] = [];
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trimEnd());
    if (m && m[2] === name) found.push(m[1] as string);
  }
  if (found.length > 1)
    throw new CliError(
      ErrorCode.BAD_REQUEST,
      `SHA256SUMS lists ${name} more than once; refusing to update.`,
    );
  return found[0];
}

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/** GET `url`; throws a one-sentence network error on failure or non-200. */
export async function get(url: string, fetchFn: Fetch, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetchFn(url, { signal });
  } catch (cause) {
    if (signal?.aborted) throw cause;
    throw new CliError(
      "NETWORK",
      `Cannot reach ${new URL(url).host}; check your connection and retry.`,
      { cause },
    );
  }
  if (!res.ok)
    throw new CliError(
      "NETWORK",
      `Download of ${url.split("/").pop()} failed (HTTP ${res.status}); retry later.`,
    );
  return res;
}

/** Fetches a small release file fully into memory (SHA256SUMS, signature). */
export async function getMeta(
  base: string,
  name: string,
  fetchFn: Fetch,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const body = new Uint8Array(await (await get(`${base}/${name}`, fetchFn, signal)).arrayBuffer());
  if (body.length > MAX_META_BYTES)
    throw new CliError(ErrorCode.BAD_REQUEST, `${name} is unexpectedly large; refusing to use it.`);
  return body;
}

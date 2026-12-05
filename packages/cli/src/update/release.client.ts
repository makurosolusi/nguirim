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

/** Compares X.Y.Z strings or number triples: negative, 0, positive. Pre-release suffixes are ignored. */
export function compareVersions(a: string | number[], b: string | number[]): number {
  const n = (v: string | number[]) =>
    typeof v === "string" ? (v.split("-")[0]?.split(".").map(Number) ?? []) : v;
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i++) {
    const d = (x?.[i] ?? 0) - (y?.[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** SHA-256 hex for `name` in `sha256sum` formatted text, or undefined. */
export function findSum(sums: string, name: string): string | undefined {
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trimEnd());
    if (m && m[2] === name) return m[1];
  }
  return undefined;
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

import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { ErrorCode } from "@nguirim/shared";
import pub from "../../../../keys/nguirim.pub" with { type: "text" };
import { CliError } from "../io/exit.service.ts";
import { replaceExecutable } from "./exe-replace.service.ts";
import { verifyMinisign } from "./minisign.service.ts";
import {
  assetFor,
  compareVersions,
  type Fetch,
  findSum,
  get,
  getMeta,
  parseVersion,
  RELEASE_BASE,
  SIG_FILE,
  SUMS_FILE,
} from "./release.client.ts";

export interface UpdateDeps {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  arch: string;
  execPath: string;
  currentVersion: string;
  say(text: string): Promise<void>;
  fetch?: Fetch;
  /** Minisign public key file text; defaults to the key embedded at build time. */
  pubKey?: string;
  signal?: AbortSignal;
}

const RUNNING_VIA_BUN = /^bun(-profile)?(\.exe)?$/i;

/** Streams `res` to `path` while hashing it; returns the SHA-256 hex of the bytes written. */
async function saveHashed(res: Response, path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher("sha256");
  const out = createWriteStream(path);
  const done = new Promise<void>((ok, bad) => out.once("finish", ok).once("error", bad));
  for await (const chunk of res.body ?? []) {
    hasher.update(chunk);
    if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
  }
  out.end();
  await done;
  return hasher.digest("hex");
}

/** `nguirim update`: fetch, verify (signature, then SHA-256) and swap in the newest release. */
export async function runUpdate(d: UpdateDeps): Promise<void> {
  if (RUNNING_VIA_BUN.test(basename(d.execPath)))
    throw new CliError(
      ErrorCode.BAD_REQUEST,
      "Self-update works only for the installed nguirim binary.",
    );
  const fetchFn: Fetch = d.fetch ?? ((url, init) => fetch(url, init));
  const base = (d.env.NGUIRIM_RELEASE_BASE ?? RELEASE_BASE).replace(/\/+$/, "");
  const asset = assetFor(d.platform, d.arch, d.env);

  const [sums, sig] = await Promise.all([
    getMeta(base, SUMS_FILE, fetchFn, d.signal),
    getMeta(base, SIG_FILE, fetchFn, d.signal),
  ]);
  const trusted = verifyMinisign(d.pubKey ?? pub, new TextDecoder().decode(sig), sums);
  const latest = parseVersion(trusted);
  if (compareVersions(latest, d.currentVersion) <= 0) {
    await d.say(`Already up to date (${d.currentVersion}).\n`);
    return;
  }
  const expected = findSum(new TextDecoder().decode(sums), asset);
  if (!expected)
    throw new CliError(
      ErrorCode.BAD_REQUEST,
      `This release has no ${asset}; try again later or build from source.`,
    );

  // Temp files sit next to the executable so the final rename stays on one filesystem.
  const gzPath = join(dirname(d.execPath), `.${basename(d.execPath)}.${process.pid}.gz`);
  const newPath = `${gzPath}.new`;
  try {
    const actual = await saveHashed(await get(`${base}/${asset}`, fetchFn, d.signal), gzPath);
    if (actual !== expected)
      throw new CliError(
        ErrorCode.BAD_REQUEST,
        `Downloaded ${asset} does not match its signed checksum; retry, and report it if it persists.`,
      );
    await pipeline(createReadStream(gzPath), createGunzip(), createWriteStream(newPath));
    await replaceExecutable(d.execPath, newPath, d.platform);
  } finally {
    await Promise.all([rm(gzPath, { force: true }), rm(newPath, { force: true })]);
  }
  await d.say(`Updated nguirim ${d.currentVersion} → ${latest.join(".")}.\n`);
}

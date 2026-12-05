// Signs dist/SHA256SUMS with minisign; the version goes in the trusted comment (plan amendment 12).
//   bun scripts/sign-release.ts [dir]      key: $NGUIRIM_SIGN_KEY or ~/.minisign/nguirim.key
// Runs offline on the owner's machine; the key never goes to CI.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { SIG_FILE, SUMS_FILE } from "./release.checksums.ts";

const ROOT = resolve(import.meta.dir, "..");
const dir = resolve(process.argv[2] ?? join(ROOT, "dist"));
const key = process.env.NGUIRIM_SIGN_KEY ?? join(homedir(), ".minisign", "nguirim.key");
const sums = join(dir, SUMS_FILE);

if (!existsSync(key)) {
  console.log(`signing skipped: no key at ${key} (set NGUIRIM_SIGN_KEY)`);
  process.exit(0);
}
if (!existsSync(sums)) throw new Error(`${sums} not found; run build:binary:all first`);

const { version } = JSON.parse(readFileSync(join(ROOT, "packages/cli/package.json"), "utf8"));
// stdio inherited so minisign can prompt for the key password.
const p = Bun.spawn(
  ["minisign", "-S", "-s", key, "-t", `nguirim ${version}`, "-m", sums, "-x", join(dir, SIG_FILE)],
  { stdio: ["inherit", "inherit", "inherit"] },
);
if ((await p.exited) !== 0) throw new Error(`minisign failed signing ${sums}`);
console.log(`signed ${sums} -> ${SIG_FILE} (nguirim ${version})`);

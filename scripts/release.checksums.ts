import { readdirSync } from "node:fs";
import { join } from "node:path";

export const SUMS_FILE = "SHA256SUMS";
export const SIG_FILE = "SHA256SUMS.minisig";

/** `sha256sum` format: `<64 hex>  <name>` per line, sorted by name, trailing newline. */
export function formatSums(entries: { name: string; sha256: string }[]): string {
  return `${[...entries]
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((e) => `${e.sha256}  ${e.name}`)
    .join("\n")}\n`;
}

/** Hashes every release file in `dir` (all but the sums and signature) and writes SHA256SUMS. */
export async function writeSums(dir: string): Promise<string> {
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== SUMS_FILE && e.name !== SIG_FILE)
    .map((e) => e.name);
  // Sequential and streamed: release binaries are ~90 MB each.
  const entries: { name: string; sha256: string }[] = [];
  for (const name of names) {
    const hasher = new Bun.CryptoHasher("sha256");
    for await (const chunk of Bun.file(join(dir, name)).stream()) hasher.update(chunk);
    entries.push({ name, sha256: hasher.digest("hex") });
  }
  const text = formatSums(entries);
  await Bun.write(join(dir, SUMS_FILE), text);
  return text;
}

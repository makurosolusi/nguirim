import { expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ArchiveError } from "../../src/archive/archive.error.ts";
import { extractTar } from "../../src/archive/extract.service.ts";
import { createTarStream, planTar } from "../../src/archive/tar-writer.service.ts";
import { collect, ls, sandbox, streamOf } from "./tar-builder.helper.ts";

const ITERATIONS = 500;

/** Deterministic PRNG (mulberry32) so a failing flip is reproducible. */
function prng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test(`${ITERATIONS} random byte flips never escape destDir and only throw typed errors`, async () => {
  const { root, dest } = await sandbox();
  const tree = join(root, "src", "tree");
  await mkdir(join(tree, "sub"), { recursive: true });
  await writeFile(join(tree, "a.txt"), "alpha");
  await writeFile(join(tree, "sub", `${"n".repeat(120)}.txt`), "long name uses PAX");
  await writeFile(join(tree, "sub", "ü.txt"), "unicode");
  const valid = await collect(createTarStream(await planTar([tree])));
  const rnd = prng(0xc0ffee);
  let rejected = 0;

  for (let i = 0; i < ITERATIONS; i++) {
    const tar = valid.slice();
    const flips = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < flips; k++) {
      const at = Math.floor(rnd() * tar.length);
      tar[at] = (tar[at] as number) ^ (1 << Math.floor(rnd() * 8));
    }
    const out = join(dest, `run-${i}`);
    try {
      await extractTar(streamOf(tar, 900), out, { maxBytes: 1 << 20, force: false });
    } catch (e) {
      rejected++;
      expect(e).toBeInstanceOf(ArchiveError);
      expect(await ls(out)).toEqual([]); // no leftovers, temp dir removed
    }
  }
  expect(rejected).toBeGreaterThan(ITERATIONS / 4);
  expect(await ls(root)).toEqual(["dest", "src"]);
  expect((await ls(dest)).length).toBe(ITERATIONS);
}, 60_000);

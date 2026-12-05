import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import { extractTar, hasFreeSpace } from "../../src/archive/extract.service.ts";
import { createTarStream, planTar } from "../../src/archive/tar-writer.service.ts";
import { collect, ls, sandbox, streamOf } from "./tar-builder.helper.ts";

const BIG = 3 * 1024 * 1024 + 17;
const LONG_DIR = `${"d".repeat(60)}/${"e".repeat(60)}/${"ü".repeat(30)}`;

/** Maps every path under `dir` to "dir" or the file's sha256. */
async function snapshot(dir: string, rel = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of (await readdir(join(dir, rel))).sort()) {
    const p = rel ? `${rel}/${name}` : name;
    if ((await stat(join(dir, p))).isDirectory()) {
      out[p] = "dir";
      Object.assign(out, await snapshot(dir, p));
    } else
      out[p] = createHash("sha256")
        .update(new Uint8Array(await readFile(join(dir, p))))
        .digest("hex");
  }
  return out;
}

async function makeTree(root: string): Promise<string> {
  const tree = join(root, "tree");
  await mkdir(join(tree, "a/b"), { recursive: true });
  await mkdir(join(tree, "empty"));
  await mkdir(join(tree, LONG_DIR), { recursive: true });
  await mkdir(join(tree, "ünï"));
  await writeFile(join(tree, "a/b/c.txt"), "hello");
  await writeFile(join(tree, "zero"), "");
  await writeFile(join(tree, "ünï/日本語 🎉.txt"), "unicode");
  await writeFile(join(tree, LONG_DIR, "deep.bin"), crypto.getRandomValues(new Uint8Array(1000)));
  await writeFile(join(tree, "big.bin"), crypto.getRandomValues(new Uint8Array(BIG)), {
    mode: 0o755,
  });
  return tree;
}

describe("tar round trip", () => {
  test("tree is byte identical and plan size equals stream length", async () => {
    const { root, dest } = await sandbox();
    const tree = await makeTree(root);
    const plan = await planTar([tree]);
    const tar = await collect(createTarStream(plan));
    expect(tar.length).toBe(plan.totalBytes);
    const res = await extractTar(streamOf(tar, 7000), dest, { maxBytes: 1e9, force: false });
    expect(res.items).toEqual(["tree"]);
    expect(res.files).toBe(5);
    expect(res.bytes).toBe(BIG + 1000 + 5 + 7);
    expect(await snapshot(join(dest, "tree"))).toEqual(await snapshot(tree));
    expect((await stat(join(dest, "tree/big.bin"))).mode & 0o111).not.toBe(0);
    expect(await ls(dest)).toEqual(["tree"]);
  });

  test("single file lands directly, multiple args become sibling items", async () => {
    const { root, dest } = await sandbox();
    await writeFile(join(root, "one.txt"), "1");
    await writeFile(join(root, "two.txt"), "22");
    const tar = await collect(
      createTarStream(await planTar([join(root, "one.txt"), join(root, "two.txt")])),
    );
    const res = await extractTar(streamOf(tar), dest, { maxBytes: 100, force: false });
    expect(res.items.sort()).toEqual(["one.txt", "two.txt"]);
    expect(await readFile(join(dest, "two.txt"), "utf8")).toBe("22");
  });

  test("existing targets are auto-renamed; force merges into existing folders", async () => {
    const { root, dest } = await sandbox();
    await writeFile(join(root, "report.pdf"), "new");
    await mkdir(join(root, "photos"));
    await writeFile(join(root, "photos/p.jpg"), "p");
    await writeFile(join(dest, "report.pdf"), "old");
    await mkdir(join(dest, "photos"));
    await writeFile(join(dest, "photos/keep"), "k");
    await writeFile(join(dest, "photos/p.jpg"), "stale");
    const tar = await collect(
      createTarStream(await planTar([join(root, "report.pdf"), join(root, "photos")])),
    );

    const first = await extractTar(streamOf(tar), dest, { maxBytes: 100, force: false });
    expect(first.items.sort()).toEqual(["photos (1)", "report (1).pdf"]);
    const second = await extractTar(streamOf(tar), dest, { maxBytes: 100, force: false });
    expect(second.items.sort()).toEqual(["photos (2)", "report (2).pdf"]);
    expect(await readFile(join(dest, "report.pdf"), "utf8")).toBe("old");
    expect(await readFile(join(dest, "photos (1)/p.jpg"), "utf8")).toBe("p");

    const forced = await extractTar(streamOf(tar), dest, { maxBytes: 100, force: true });
    expect(forced.items.sort()).toEqual(["photos", "report.pdf"]);
    expect(await readFile(join(dest, "report.pdf"), "utf8")).toBe("new");
    expect(await ls(join(dest, "photos"))).toEqual(["keep", "p.jpg"]); // merged, not replaced
    expect(await readFile(join(dest, "photos/p.jpg"), "utf8")).toBe("p");
    expect(await readFile(join(dest, "photos/keep"), "utf8")).toBe("k");
    expect((await ls(dest)).some((n) => n.startsWith(".nguirim-tmp-"))).toBe(false);
  });

  test("planTar rejects symlinks inside and as input", async () => {
    const { root } = await sandbox();
    await mkdir(join(root, "d"));
    await symlink("/etc/passwd", join(root, "d/link"));
    await expect(planTar([join(root, "d")])).rejects.toThrow(/symlink/);
    await expect(planTar([join(root, "d/link")])).rejects.toThrow(/symlink/);
  });

  test("planTar rejects names the receiver would refuse", async () => {
    const { root } = await sandbox();
    await writeFile(join(root, "nul.txt"), "x");
    await expect(planTar([join(root, "nul.txt")])).rejects.toMatchObject({
      code: ErrorCode.BAD_REQUEST,
      message: expect.stringContaining("not portable"),
    });
  });

  test("planTar rejects duplicate basenames as BAD_REQUEST", async () => {
    const { root } = await sandbox();
    await mkdir(join(root, "x"));
    await writeFile(join(root, "a"), "1");
    await writeFile(join(root, "x/a"), "2");
    await expect(planTar([join(root, "a"), join(root, "x/a")])).rejects.toMatchObject({
      code: ErrorCode.BAD_REQUEST,
    });
  });

  test("file size or mtime changing after planning errors the stream", async () => {
    const { root } = await sandbox();
    const f = join(root, "f.bin");
    await writeFile(f, "abcdef");
    const grown = await planTar([f]);
    await appendFile(f, "more");
    await expect(collect(createTarStream(grown))).rejects.toThrow(/changed while/);

    await writeFile(f, "abcdef");
    const touched = await planTar([f]);
    await utimes(f, new Date(1_000_000), new Date(1_000_000));
    await expect(collect(createTarStream(touched))).rejects.toThrow(/changed while/);
  });

  test("hasFreeSpace compares against available bytes, also for missing dirs", async () => {
    const { dest } = await sandbox();
    expect(await hasFreeSpace(dest, 1)).toBe(true);
    expect(await hasFreeSpace(join(dest, "not/yet"), 1)).toBe(true);
    expect(await hasFreeSpace(dest, Number.MAX_SAFE_INTEGER)).toBe(false);
  });
});

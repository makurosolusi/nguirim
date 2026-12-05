import { describe, expect, test } from "bun:test";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ErrorCode } from "@nguirim/shared";
import { extractTar, writeFully } from "../../src/archive/extract.service.ts";
import { headerChecksum, writeOctal } from "../../src/archive/tar-format.constants.ts";
import { createTarStream, planTar } from "../../src/archive/tar-writer.service.ts";
import {
  collect,
  ls,
  paxBody,
  type RawEntry,
  rawTar,
  sandbox,
  streamOf,
} from "./tar-builder.helper.ts";

const f = (name: string, extra: Partial<RawEntry> = {}): RawEntry => ({
  name,
  body: "x",
  ...extra,
});
const cases: Record<string, Uint8Array> = {
  "parent traversal": rawTar([f("../x")]),
  "nested traversal": rawTar([f("a/../../x")]),
  absolute: rawTar([f("/abs")]),
  "drive path": rawTar([f("C:\\x")]),
  "drive relative": rawTar([f("C:x")]),
  "UNC forward": rawTar([f("//srv/share/x")]),
  "UNC backslash": rawTar([f("\\\\srv\\share\\x")]),
  "backslash traversal": rawTar([f("a\\..\\..\\b")]),
  "reserved CON": rawTar([f("CON")]),
  "reserved nul.txt": rawTar([f("nul.txt")]),
  "reserved nested": rawTar([f("ok/Aux/x")]),
  "alternate stream": rawTar([f("x:stream")]),
  "control char": rawTar([f("a\u0001b")]),
  "empty segment": rawTar([f("a//b")]),
  "trailing dot": rawTar([f("a/b.")]),
  "dot segment": rawTar([f("./x")]),
  "scratch dir name": rawTar([f(".nguirim-tmp-evil/x")]),
  "scratch dir name cased": rawTar([f(".NGUIRIM-TMP-evil/x")]),
  "EOF right after PAX header": rawTar([{ name: "pax", type: "x", size: 100 }], { end: false }),
  "PAX record without equals": rawTar([{ name: "pax", type: "x", body: "10 nopath\n" }, f("ok")]),
  "PAX non-digit length": rawTar([{ name: "pax", type: "x", body: "+9 path=\n" }, f("ok")]),
  symlink: rawTar([{ name: "l", type: "2", linkname: "/etc/passwd" }]),
  hardlink: rawTar([{ name: "l", type: "1", linkname: "target" }]),
  "char device": rawTar([{ name: "d", type: "3" }]),
  "block device": rawTar([{ name: "d", type: "4" }]),
  fifo: rawTar([{ name: "p", type: "6" }]),
  "setuid mode 4777": rawTar([f("x", { mode: 0o4777 })]),
  "case collision": rawTar([f("A"), f("a")]),
  "NFC/NFD collision": rawTar([f("\u00e9"), f("e\u0301")]),
  "duplicate path": rawTar([f("a"), f("a")]),
  "file then nested under it": rawTar([f("a"), f("a/b")]),
  "PAX path traversal": rawTar([
    { name: "pax", type: "x", body: paxBody({ path: "../x" }) },
    f("ok"),
  ]),
  "PAX linkpath": rawTar([
    { name: "pax", type: "x", body: paxBody({ linkpath: "/etc" }) },
    f("ok"),
  ]),
  "PAX size override": rawTar([{ name: "pax", type: "x", body: paxBody({ size: "0" }) }, f("ok")]),
  "global PAX path": rawTar([{ name: "g", type: "g", body: paxBody({ path: "../x" }) }, f("ok")]),
  "GNU long name": rawTar([{ name: "././@LongLink", type: "L", body: "../../x\0" }, f("ok")]),
  "GNU long link": rawTar([{ name: "././@LongLink", type: "K", body: "/etc\0" }, f("ok")]),
  "bad checksum": rawTar([f("ok", { badChecksum: true })]),
  "bad magic": rawTar([f("ok", { magic: "gnu  \0" })]),
  "link name on file": rawTar([f("ok", { linkname: "/etc/passwd" })]),
  "directory with body": rawTar([{ name: "d/", type: "5", body: "x" }]),
  "missing end blocks": rawTar([f("ok")], { end: false }),
  "truncated body": rawTar([f("ok", { size: 5000 })], { end: false }),
  "truncated header": rawTar([f("ok")]).subarray(0, 700),
};
const badUtf8 = rawTar([f("ab")]);
badUtf8[0] = 0xff;
writeOctal(badUtf8, 148, 7, headerChecksum(badUtf8));
cases["invalid UTF-8 name"] = badUtf8;
cases["truncated mid body"] = rawTar([f("ok", { body: "y".repeat(2000) })]).subarray(0, 1000);

async function expectRejected(tar: Uint8Array, maxBytes = 1 << 20): Promise<void> {
  const { root, dest } = await sandbox();
  await expect(
    extractTar(streamOf(tar, 333), dest, { maxBytes, force: false }),
  ).rejects.toMatchObject({
    code: ErrorCode.UNSAFE_ARCHIVE,
  });
  expect(await ls(root)).toEqual(["dest"]);
  expect(await ls(dest)).toEqual([]);
}

describe("limits and robustness", () => {
  test("maxEntries cap rejects with UNSAFE_ARCHIVE", async () => {
    const { dest } = await sandbox();
    const tar = rawTar([f("a"), f("b"), f("c")]);
    await expect(
      extractTar(streamOf(tar), dest, { maxBytes: 100, force: false, maxEntries: 2 }),
    ).rejects.toMatchObject({ code: ErrorCode.UNSAFE_ARCHIVE });
    expect(await ls(dest)).toEqual([]);
  });

  test("writeFully loops over short writes", async () => {
    const written: number[] = [];
    const fh = {
      async write(buf: Uint8Array, off: number, len: number) {
        const n = Math.min(3, len);
        written.push(...buf.subarray(off, off + n));
        return { bytesWritten: n };
      },
    };
    const data = Uint8Array.from({ length: 10 }, (_, i) => i);
    await writeFully(fh, data);
    expect(written).toEqual([...data]);
  });

  test("stale scratch dirs are swept, fresh ones kept", async () => {
    const { dest } = await sandbox();
    await mkdir(join(dest, ".nguirim-tmp-old"));
    await mkdir(join(dest, ".nguirim-tmp-new"));
    const old = new Date(Date.now() - 2 * 3600_000);
    await utimes(join(dest, ".nguirim-tmp-old"), old, old);
    await extractTar(streamOf(rawTar([f("a")])), dest, { maxBytes: 100, force: false });
    expect((await ls(dest)).sort()).toEqual([".nguirim-tmp-new", "a"]);
  });
});

describe("hostile archives", () => {
  for (const [name, tar] of Object.entries(cases)) {
    test(`rejects ${name}`, () => expectRejected(tar));
  }

  test("rejects an archive over maxBytes (declared and cumulative)", async () => {
    await expectRejected(rawTar([f("a", { body: "z".repeat(600) })]), 500);
    await expectRejected(
      rawTar([f("a", { body: "z".repeat(300) }), f("b", { body: "z".repeat(300) })]),
      500,
    );
  });

  test("rejection leaves pre-existing files untouched", async () => {
    const { dest } = await sandbox();
    await writeFile(join(dest, "keep.txt"), "k");
    await mkdir(join(dest, "sub"));
    await expect(
      extractTar(streamOf(rawTar([f("good"), f("../evil")])), dest, { maxBytes: 100, force: true }),
    ).rejects.toMatchObject({ code: ErrorCode.UNSAFE_ARCHIVE });
    expect((await ls(dest)).sort()).toEqual(["keep.txt", "sub"]);
  });

  test("source error mid-stream is rethrown unchanged and the temp dir removed", async () => {
    const { root, dest } = await sandbox();
    await writeFile(join(root, "big"), new Uint8Array(100_000));
    const tar = await collect(createTarStream(await planTar([join(root, "big")])));
    const err = await extractTar(streamOf(tar, 4096, 50_000), dest, {
      maxBytes: 1e9,
      force: false,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("source boom");
    expect(await ls(dest)).toEqual([]);
  });

  test("source error after the end blocks still aborts (late integrity failure)", async () => {
    const { dest } = await sandbox();
    const tar = rawTar([f("a")]);
    const err = await extractTar(streamOf(tar, 600, tar.length), dest, {
      maxBytes: 100,
      force: false,
    }).catch((e) => e);
    expect((err as Error).message).toBe("source boom");
    expect(await ls(dest)).toEqual([]);
  });
});

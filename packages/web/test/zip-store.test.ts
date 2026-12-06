import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  crc32,
  ZIP_MAX_ENTRIES,
  ZipError,
  type ZipPart,
  zipStore,
} from "../src/app/zip-store.service.ts";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

/** Run parts through zipStore and join the output. */
async function zip(parts: Iterable<ZipPart>, maxBytes?: number): Promise<Uint8Array> {
  const { readable, writable } = zipStore(undefined, maxBytes);
  const w = writable.getWriter();
  const done = (async () => {
    for (const p of parts) await w.write(p);
    await w.close();
  })().catch(() => {}); // the same error comes out of the readable below
  const chunks: Uint8Array[] = [];
  for await (const c of readable) chunks.push(c);
  await done;
  return new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
}

const file = (name: string, ...chunks: Uint8Array[]): ZipPart[] => [
  { kind: "start", name },
  ...chunks.map((chunk): ZipPart => ({ kind: "data", chunk })),
  { kind: "end" },
];

/** Minimal zip reader: central directory -> entries, verifying local headers, sizes and CRCs. */
function read(zipBytes: Uint8Array) {
  const v = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.length);
  const eocd = zipBytes.length - 22;
  expect(v.getUint32(eocd, true)).toBe(0x06054b50);
  const count = v.getUint16(eocd + 10, true);
  expect(v.getUint16(eocd + 8, true)).toBe(count);
  expect(v.getUint32(eocd + 12, true) + v.getUint32(eocd + 16, true)).toBe(eocd);
  let p = v.getUint32(eocd + 16, true);
  const out: { name: string; data: Uint8Array; flags: number }[] = [];
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const flags = v.getUint16(p + 8, true);
    expect(v.getUint16(p + 10, true)).toBe(0); // stored
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 20, true);
    expect(v.getUint32(p + 24, true)).toBe(size);
    const nameLen = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(zipBytes.subarray(p + 46, p + 46 + nameLen));
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const dataStart = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = zipBytes.subarray(dataStart, dataStart + size);
    expect(crc32(data)).toBe(crc);
    expect(v.getUint32(dataStart + size, true)).toBe(0x08074b50); // data descriptor
    expect(v.getUint32(dataStart + size + 4, true)).toBe(crc);
    out.push({ name, data, flags });
    p += 46 + nameLen;
  }
  expect(p).toBe(eocd);
  return out;
}

test("crc32 matches known fixtures and streams across chunks", () => {
  expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
  expect(crc32(new Uint8Array())).toBe(0);
  expect(crc32(enc.encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  const whole = enc.encode("hello world");
  expect(crc32(whole.subarray(5), crc32(whole.subarray(0, 5)))).toBe(crc32(whole));
});

test("produced zip parses back: names, bytes, CRCs, UTF-8 flag, empty entry", async () => {
  const big = new Uint8Array(200_000).map((_, i) => i * 7);
  const out = await zip([
    ...file("a.txt", enc.encode("hello "), enc.encode("world")),
    ...file("dir/ünï-日本.bin", big),
    ...file("empty"),
  ]);
  const entries = read(out);
  expect(entries.map((e) => e.name)).toEqual(["a.txt", "dir/ünï-日本.bin", "empty"]);
  expect(dec.decode(entries[0]?.data)).toBe("hello world");
  expect(entries[1]?.data).toEqual(big);
  expect(entries[2]?.data.length).toBe(0);
  for (const e of entries) expect(e.flags & 0x0800).toBe(0x0800);
});

test("an empty archive is just the end record", async () => {
  expect((await zip([])).length).toBe(22);
});

test("unzip -t accepts the archive", async () => {
  if (!Bun.which("unzip")) return; // optional external check; the reader above is the real one
  const dir = mkdtempSync(join(tmpdir(), "nguirim-zip-"));
  try {
    const path = join(dir, "t.zip");
    writeFileSync(
      path,
      await zip([...file("a.txt", enc.encode("hi")), ...file("b/ü.txt", enc.encode("yo"))]),
    );
    const r = Bun.spawnSync(["unzip", "-t", path]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout.toString()).toContain("No errors detected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("65,535 entries are fine, the 65,536th is refused as UNSAFE_ARCHIVE", async () => {
  const many = function* (n: number): Generator<ZipPart> {
    for (let i = 0; i < n; i++) yield* file(`f${i}`);
  };
  expect(read(await zip(many(ZIP_MAX_ENTRIES))).length).toBe(65_535);
  const err = await zip(many(ZIP_MAX_ENTRIES + 1)).catch((e) => e);
  expect(err).toBeInstanceOf(ZipError);
  expect(err.code).toBe("UNSAFE_ARCHIVE");
});

test("misuse fails with UNSAFE_ARCHIVE: data outside an entry, unfinished entry", async () => {
  const stray = await zip([{ kind: "data", chunk: new Uint8Array(1) }]).catch((e) => e);
  expect(stray.code).toBe("UNSAFE_ARCHIVE");
  const open = await zip([{ kind: "start", name: "x" }]).catch((e) => e);
  expect(open.code).toBe("UNSAFE_ARCHIVE");
});

test("data past the archive limit fails with TOO_LARGE", async () => {
  const err = await zip(file("big", new Uint8Array(1000)), 500).catch((e) => e);
  expect(err).toBeInstanceOf(ZipError);
  expect(err.code).toBe("TOO_LARGE");
  expect((await zip(file("ok", new Uint8Array(100)), 1000)).length).toBeGreaterThan(100);
});

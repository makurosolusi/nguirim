import { expect, test } from "bun:test";
import { BLOCK, entryHeaders, IntegrityError, MODE_FILE, padTo } from "@nguirim/core";
import { TOO_MANY_FILES } from "../src/app/messages.ts";
import { planFiles } from "../src/app/tar-files.service.ts";
import { saveInto, savePlan, unpack } from "../src/app/unpack.service.ts";
import { ZIP_MAX_ENTRIES } from "../src/app/zip-store.service.ts";

const enc = new TextEncoder();
const bytesOf = async (s: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(s).arrayBuffer());

/** A raw tar of `[path, body]` members, names unchecked (core's header writer does not validate). */
function rawTar(members: [string, string, ("file" | "dir")?][]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const [archivePath, body, kind = "file"] of members) {
    const data = enc.encode(body);
    parts.push(
      ...entryHeaders({ archivePath, kind, size: data.length, mtimeMs: 0, mode: MODE_FILE }),
    );
    parts.push(data, new Uint8Array(padTo(data.length)));
  }
  parts.push(new Uint8Array(2 * BLOCK));
  return new Uint8Array(Buffer.concat(parts));
}
const stream = (b: Uint8Array) => new Blob([b as BlobPart]).stream();
const zipPlan = { name: "x.zip", zip: true };

test("a lone file is saved as itself; a folder with one file and several files become a zip", async () => {
  const one = planFiles([{ file: new File(["hi"], "a.txt"), path: "a.txt" }]);
  expect(savePlan(one.offer)).toEqual({ name: "a.txt", zip: false, size: 2 });
  const out = await bytesOf(unpack(one.payload(), savePlan(one.offer), "files"));
  expect(new TextDecoder().decode(out)).toBe("hi");

  const nested = planFiles([{ file: new File(["hi"], "a.txt"), path: "d/a.txt" }]);
  expect(savePlan(nested.offer)).toEqual({ name: "d.zip", zip: true });
  expect(savePlan({ kind: "text", name: "text", fileCount: 1, bytes: 9 })).toEqual({
    name: "text.txt",
    zip: false,
    size: 9,
  });
});

test("zip output lists every entry with folders as name/", async () => {
  const src = planFiles([
    { file: new File(["1"], "a"), path: "d/a" },
    { file: new File(["22"], "b"), path: "d/e/b" },
  ]);
  const zip = await bytesOf(unpack(src.payload(), savePlan(src.offer), "files"));
  const v = new DataView(zip.buffer);
  const eocd = zip.length - 22;
  expect(v.getUint32(eocd, true)).toBe(0x06054b50);
  expect(v.getUint16(eocd + 10, true)).toBe(4);
  const text = new TextDecoder().decode(zip);
  for (const name of ["d/", "d/a", "d/e/", "d/e/b"]) expect(text).toContain(name);
});

const hostile: Record<string, [string, string, ("file" | "dir")?][]> = {
  "zip-slip": [["../evil", "x"]],
  "nested zip-slip": [["a/../../evil", "x"]],
  absolute: [["/etc/passwd", "x"]],
  backslash: [["a\\..\\evil", "x"]],
  "drive letter": [["C:evil", "x"]],
  bidi: [["invoice‮fdp.exe", "x"]],
  duplicate: [
    ["a", "1"],
    ["a", "2"],
  ],
  "case collision": [
    ["Readme", "1"],
    ["README", "2"],
  ],
  "file vs folder": [
    ["a", "1"],
    ["a/b", "2"],
  ],
};

for (const [label, members] of Object.entries(hostile)) {
  test(`unpack refuses ${label} with UNSAFE_ARCHIVE`, async () => {
    await expect(bytesOf(unpack(stream(rawTar(members)), zipPlan, "files"))).rejects.toMatchObject({
      code: "UNSAFE_ARCHIVE",
    });
  });
}

test("a lone-file plan refuses a tar holding anything else", async () => {
  const tar = rawTar([
    ["a.txt", "1"],
    ["b.txt", "2"],
  ]);
  const plan = { name: "a.txt", zip: false, size: 1 };
  await expect(bytesOf(unpack(stream(tar), plan, "files"))).rejects.toMatchObject({
    code: "UNSAFE_ARCHIVE",
  });
});

test("more than 65,535 entries is refused with the use-the-CLI sentence", async () => {
  let n = 0;
  // Directory members d0..d65535: one header block each, generated lazily.
  const src = new ReadableStream<Uint8Array>({
    pull(c) {
      if (n > ZIP_MAX_ENTRIES) {
        c.enqueue(new Uint8Array(2 * BLOCK));
        return c.close();
      }
      const dir = {
        archivePath: `d${n++}`,
        kind: "dir" as const,
        size: 0,
        mtimeMs: 0,
        mode: 0o755,
      };
      c.enqueue(entryHeaders(dir)[0] as Uint8Array);
    },
  });
  await expect(bytesOf(unpack(src, zipPlan, "files"))).rejects.toThrow(TOO_MANY_FILES);
});

test("an upstream integrity failure surfaces as itself, not as an archive error", async () => {
  const tar = rawTar([["a", "1"]]);
  const failing = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(tar.subarray(0, BLOCK * 2));
      c.error(new IntegrityError("record 3 failed"));
    },
  });
  await expect(bytesOf(unpack(failing, zipPlan, "files"))).rejects.toBeInstanceOf(IntegrityError);
});

test("savePlan refuses a path or bidi name and more files than a zip holds, before Save", () => {
  const offer = { kind: "files" as const, name: "a", fileCount: 2, bytes: 4096 };
  for (const name of ["../a", "a/b", "/a", "a\u202Etxt.exe", ""]) {
    expect(() => savePlan({ ...offer, name }), name).toThrow();
  }
  expect(() => savePlan({ ...offer, fileCount: ZIP_MAX_ENTRIES + 1 })).toThrow(TOO_MANY_FILES);
  expect(savePlan({ ...offer, fileCount: ZIP_MAX_ENTRIES })).toEqual({ name: "a.zip", zip: true });
});

test("saveInto aborts the sink when accept() fails before the stream starts, and commits only clean streams", async () => {
  const events: string[] = [];
  const sink = {
    tier: "sw" as const,
    writable: new WritableStream<Uint8Array>(),
    commit: async () => void events.push("commit"),
    abort: async () => void events.push("abort"),
  };
  const offer = { kind: "text" as const, name: "text", fileCount: 1, bytes: 2 };
  const plan = savePlan(offer);
  const leftEarly = { offer, accept: async () => Promise.reject(new Error("sender left")) };
  await expect(saveInto(leftEarly, sink, plan)).rejects.toThrow("sender left");
  expect(events).toEqual(["abort"]);

  events.length = 0;
  const clean = {
    offer,
    accept: async (fn: (s: ReadableStream<Uint8Array>) => Promise<void>) =>
      fn(stream(enc.encode("hi"))),
  };
  await saveInto(clean, { ...sink, writable: new WritableStream<Uint8Array>() }, plan);
  expect(events).toEqual(["commit"]);
});

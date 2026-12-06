import { expect, test } from "bun:test";
import { readTar } from "@nguirim/core";
import { UserError } from "../src/app/messages.ts";
import { planFiles } from "../src/app/tar-files.service.ts";

const bytesOf = async (s: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(s).arrayBuffer());
const file = (name: string, body: string | Uint8Array) =>
  new File([body as BlobPart], name, { lastModified: 1_700_000_000_000 });

test("web tar round-trips through core readTar with the exact offered length", async () => {
  const big = new Uint8Array(200_000).map((_, i) => i % 251);
  const src = planFiles([
    { file: file("a.txt", "hello"), path: "docs/a.txt" },
    { file: file("big.bin", big), path: "docs/sub/big.bin" },
    { file: file("ü.md", ""), path: "docs/ü.md" },
  ]);
  expect(src.offer).toMatchObject({ kind: "files", name: "docs", fileCount: 3, size: 200_005 });
  const tar = await bytesOf(src.payload());
  expect(tar.length).toBe(src.offer.bytes);

  const seen: [string, string, number][] = [];
  const bodies = new Map<string, Uint8Array>();
  for await (const e of readTar(new Blob([tar]).stream())) {
    seen.push([e.path, e.kind, e.size]);
    bodies.set(e.path, await bytesOf(e.body));
  }
  expect(seen).toEqual([
    ["docs", "dir", 0],
    ["docs/a.txt", "file", 5],
    ["docs/sub", "dir", 0],
    ["docs/sub/big.bin", "file", 200_000],
    ["docs/ü.md", "file", 0],
  ]);
  expect(new TextDecoder().decode(bodies.get("docs/a.txt"))).toBe("hello");
  expect(bodies.get("docs/sub/big.bin")).toEqual(big);
});

test("several loose files are offered as 'N items'; one file keeps its name", () => {
  const two = planFiles([
    { file: file("a", "1"), path: "a" },
    { file: file("b", "2"), path: "b" },
  ]);
  expect(two.offer.name).toBe("2 items");
  expect(planFiles([{ file: file("x.pdf", "1"), path: "x.pdf" }]).offer).toMatchObject({
    name: "x.pdf",
    fileCount: 1,
    size: 1,
  });
});

test("names the receiver would refuse are refused before any room is made", () => {
  const bad = ["a/../b", "con.txt", "x‮txt.exe", "a:b", "trailing."];
  for (const path of bad) {
    expect(() => planFiles([{ file: file("f", "1"), path }]), path).toThrow(UserError);
  }
  const dupes = [
    { file: file("A", "1"), path: "A.txt" },
    { file: file("a", "1"), path: "a.txt" },
  ];
  expect(() => planFiles(dupes)).toThrow(UserError);
  expect(() => planFiles([])).toThrow(UserError);
});

test("a file that changed size after picking fails the stream instead of corrupting it", async () => {
  const src = planFiles([{ file: file("a", "12345"), path: "a" }]);
  // Simulate an edit: the File now yields fewer bytes than its header promised.
  const short = file("a", "123");
  Object.defineProperty(short, "size", { value: 5 });
  const lying = planFiles([{ file: short, path: "a" }]);
  expect(src.offer.bytes).toBe(lying.offer.bytes);
  await expect(bytesOf(lying.payload())).rejects.toThrow("changed while it was being sent");
});

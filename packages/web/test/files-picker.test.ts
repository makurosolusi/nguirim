import { expect, test } from "bun:test";
import { type DropItem, filesFromDrop, filesFromInput } from "../src/app/files.picker.ts";

const file = (name: string, rel = "") => {
  const f = new File(["x"], name);
  if (rel) Object.defineProperty(f, "webkitRelativePath", { value: rel });
  return f;
};
const fileEntry = (path: string) => ({
  isFile: true,
  isDirectory: false,
  fullPath: path,
  file: (ok: (f: File) => void) => ok(file(path.split("/").pop() ?? path)),
});
/** Directory whose reader hands out `children` in batches of `batch`, then an empty batch. */
const dirEntry = (path: string, children: unknown[], batch = 2) => ({
  isFile: false,
  isDirectory: true,
  fullPath: path,
  createReader() {
    let i = 0;
    return {
      readEntries(ok: (e: unknown[]) => void) {
        ok(children.slice(i, i + batch));
        i += batch;
      },
    };
  },
});
const item = (entry: unknown, plain?: File): DropItem => ({
  kind: "file",
  webkitGetAsEntry: entry === undefined ? undefined : () => entry as never,
  getAsFile: () => plain ?? null,
});

test("input files keep their relative path (folder input) or fall back to the name", () => {
  const picked = filesFromInput([file("a.txt"), file("b.txt", "dir/sub/b.txt")]);
  expect(picked.map((p) => p.path)).toEqual(["a.txt", "dir/sub/b.txt"]);
});

test("a dropped folder is walked recursively, across reader batches", async () => {
  const tree = dirEntry("/photos", [
    fileEntry("/photos/1.jpg"),
    fileEntry("/photos/2.jpg"),
    dirEntry("/photos/more", [fileEntry("/photos/more/3.jpg")]),
    fileEntry("/photos/4.jpg"),
  ]);
  const picked = await filesFromDrop([item(tree), item(fileEntry("/loose.txt"))]);
  expect(picked.map((p) => p.path)).toEqual([
    "photos/1.jpg",
    "photos/2.jpg",
    "photos/more/3.jpg",
    "photos/4.jpg",
    "loose.txt",
  ]);
  expect(picked.every((p) => p.file instanceof File)).toBe(true);
});

test("entries are collected before the first await; browsers without entries use getAsFile", async () => {
  let live = true;
  const guarded: DropItem = {
    kind: "file",
    webkitGetAsEntry: () => {
      if (!live) throw new Error("DataTransfer list is dead");
      return fileEntry("/a.txt") as never;
    },
    getAsFile: () => null,
  };
  const second: DropItem = { ...guarded, webkitGetAsEntry: guarded.webkitGetAsEntry };
  const p = filesFromDrop([guarded, second]);
  live = false; // the list dies right after the synchronous part
  expect((await p).map((x) => x.path)).toEqual(["a.txt", "a.txt"]);
  const plain = file("p.txt");
  expect(
    (await filesFromDrop([item(undefined, plain), { kind: "string", getAsFile: () => null }])).map(
      (x) => x.path,
    ),
  ).toEqual(["p.txt"]);
});

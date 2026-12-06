/** core runs in Bun and browsers: its sources may use neither node built-ins nor Buffer. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { b64, unb64 } from "../src/index.ts";

const SRC = join(import.meta.dir, "../src");

describe("portability", () => {
  test("no node: imports, require, Buffer, process or Bun in core/src", async () => {
    const files = await Array.fromAsync(new Bun.Glob("**/*.ts").scan(SRC));
    expect(files.length).toBeGreaterThan(10);
    const hits: string[] = [];
    for (const f of files) {
      const text = await Bun.file(join(SRC, f)).text();
      for (const [i, line] of text.split("\n").entries()) {
        if (/["']node:|\brequire\(|\bBuffer\b|\bprocess\.|\bBun\./.test(line))
          hits.push(`${f}:${i + 1}`);
      }
    }
    expect(hits).toEqual([]);
  });

  test("b64/unb64 match node's base64 and reject malformed input as empty", () => {
    for (const n of [0, 1, 2, 3, 31, 32, 33, 70_000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 0xff);
      const s = b64(bytes);
      expect(s).toBe(Buffer.from(bytes).toString("base64"));
      expect(unb64(s)).toEqual(bytes);
    }
    expect(unb64("not base64!")).toEqual(new Uint8Array(0));
    expect(unb64(42)).toEqual(new Uint8Array(0));
  });
});

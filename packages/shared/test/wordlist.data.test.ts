import { describe, expect, test } from "bun:test";
import { WORDLIST } from "../src/index.ts";

// test-only: CLI subcommands and flag names a word must never collide with.
const CLI_WORDS = [
  "send",
  "update",
  "config",
  "receive",
  "reset",
  "help",
  "version",
  "force",
  "quiet",
  "server",
  "ask",
  "text",
];

function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        (prev[j] as number) + 1,
        (cur[j - 1] as number) + 1,
        (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length] as number;
}

describe("wordlist", () => {
  test("has 128-400 words (the nameplate pool is the list size)", () => {
    expect(WORDLIST.length).toBeGreaterThanOrEqual(128);
    expect(WORDLIST.length).toBeLessThanOrEqual(400);
  });

  test("contains the doc example words", () => {
    for (const w of ["sapi", "kuda", "kerbau"]) expect(WORDLIST).toContain(w);
  });

  test("contains no fruit or English words (sample of removed entries)", () => {
    // test-only: fruits and English loan names dropped when the list became animals-only.
    const removed = [
      "jambu",
      "apel",
      "mangga",
      "durian",
      "lychee",
      "walnut",
      "puma",
      "cheetah",
      "lynx",
      "llama",
    ];
    for (const w of removed) expect(WORDLIST).not.toContain(w);
  });

  test("every word is a single lowercase token of 3-8 letters", () => {
    for (const w of WORDLIST) expect(w).toMatch(/^[a-z]{3,8}$/);
  });

  test("no duplicates", () => {
    expect(new Set(WORDLIST).size).toBe(WORDLIST.length);
  });

  test("no word collides with a CLI word", () => {
    for (const w of CLI_WORDS) expect(WORDLIST).not.toContain(w);
  });

  test("every pair has edit distance > 1 (typos stay unambiguous)", () => {
    const bad: string[] = [];
    for (let i = 0; i < WORDLIST.length; i++) {
      for (let j = i + 1; j < WORDLIST.length; j++) {
        const [a, b] = [WORDLIST[i] as string, WORDLIST[j] as string];
        if (levenshtein(a, b) <= 1) bad.push(`${a}/${b}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

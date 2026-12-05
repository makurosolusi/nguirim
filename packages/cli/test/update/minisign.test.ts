import { beforeAll, describe, expect, test } from "bun:test";
import { verifyMinisign } from "../../src/update/minisign.service.ts";
import { makeKey, sign, type TestKey } from "./minisign.harness.ts";

const SUMS = "abc  nguirim-linux-x64.gz\n";
const enc = (s: string) => new TextEncoder().encode(s);
let key: TestKey;
let other: TestKey;

beforeAll(async () => {
  key = await makeKey();
  other = await makeKey();
});

describe("verifyMinisign", () => {
  test("accepts a prehashed (ED) signature and returns the trusted comment", async () => {
    const sig = await sign(key, SUMS, "nguirim 9.9.9");
    expect(verifyMinisign(key.pub, sig, enc(SUMS))).toBe("nguirim 9.9.9");
  });

  test("accepts a legacy (Ed) signature", async () => {
    const sig = await sign(key, SUMS, "nguirim 1.2.3", true);
    expect(verifyMinisign(key.pub, sig, enc(SUMS))).toBe("nguirim 1.2.3");
  });

  test("rejects a tampered file", async () => {
    const sig = await sign(key, SUMS, "nguirim 9.9.9");
    expect(() => verifyMinisign(key.pub, sig, enc(`${SUMS}evil  x\n`))).toThrow(
      /does not match its signature/,
    );
  });

  test("rejects a tampered trusted comment", async () => {
    const sig = await sign(key, SUMS, "nguirim 9.9.9");
    const forged = sig.replace("nguirim 9.9.9", "nguirim 99.0.0");
    expect(() => verifyMinisign(key.pub, forged, enc(SUMS))).toThrow(/trusted comment was altered/);
  });

  test("rejects a signature from another key (different key id)", async () => {
    const sig = await sign(other, SUMS, "nguirim 9.9.9");
    expect(() => verifyMinisign(key.pub, sig, enc(SUMS))).toThrow(/different key/);
  });

  test("rejects a forged key id with the wrong key material", async () => {
    // Same key id as `key` but signed by `other`: the Ed25519 check must still fail.
    const sig = await sign(other, SUMS, "nguirim 9.9.9");
    const otherBlob = new Uint8Array(Buffer.from(sig.split("\n")[1] as string, "base64"));
    const keyBlob = Buffer.from(key.pub.split("\n")[1] as string, "base64");
    otherBlob.set(keyBlob.subarray(2, 10), 2);
    const lines = sig.split("\n");
    lines[1] = Buffer.from(otherBlob).toString("base64");
    expect(() => verifyMinisign(key.pub, lines.join("\n"), enc(SUMS))).toThrow(/Release signature/);
  });

  test("rejects malformed input", () => {
    expect(() => verifyMinisign(key.pub, "garbage\n", enc(SUMS))).toThrow(/signature/);
  });
});

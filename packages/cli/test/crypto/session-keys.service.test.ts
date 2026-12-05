import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { ControlMessage } from "@nguirim/shared";
import { IntegrityError } from "../../src/crypto/integrity.error.ts";
import {
  confirmMac,
  deriveSessionKeys,
  lanTagR,
  lanTagS,
  openControl,
  SeqTracker,
  sealControl,
  verifyConfirm,
  verifyLanTagR,
  verifyLanTagS,
} from "../../src/crypto/session-keys.service.ts";

const isk = new Uint8Array(randomBytes(64));
const sid = new Uint8Array(randomBytes(16));
const offer: ControlMessage = {
  t: "offer",
  kind: "files",
  name: "photos",
  fileCount: 3,
  bytes: 10,
  wireBytes: 78,
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

describe("deriveSessionKeys", () => {
  test("deterministic, all keys 32 bytes and distinct", async () => {
    const a = await deriveSessionKeys(isk, sid);
    const b = await deriveSessionKeys(isk, sid);
    const all = Object.values(a).map(hex);
    expect(all).toEqual(Object.values(b).map(hex));
    expect(Object.values(a).every((k) => k.length === 32)).toBe(true);
    expect(new Set(all).size).toBe(5);
  });

  test("salt (sid) changes every key", async () => {
    const a = await deriveSessionKeys(isk, sid);
    const b = await deriveSessionKeys(isk, new Uint8Array(16));
    expect(hex(a.mboxS2r)).not.toBe(hex(b.mboxS2r));
    expect(hex(a.lan)).not.toBe(hex(b.lan));
  });
});

describe("key confirmation", () => {
  const Ya = new Uint8Array(randomBytes(32));
  const Yb = new Uint8Array(randomBytes(32));

  test("verifies matching MAC, rejects other key, swapped points, short MAC", async () => {
    const k = await deriveSessionKeys(isk, sid);
    const mac = confirmMac(k.confirmS, Ya, Yb);
    expect(mac.length).toBe(32);
    expect(verifyConfirm(k.confirmS, Ya, Yb, mac)).toBe(true);
    expect(verifyConfirm(k.confirmR, Ya, Yb, mac)).toBe(false);
    expect(verifyConfirm(k.confirmS, Yb, Ya, mac)).toBe(false);
    expect(verifyConfirm(k.confirmS, Ya, Yb, mac.subarray(0, 31))).toBe(false);
  });

  test("wrong ISK (wrong password) fails confirmation", async () => {
    const good = await deriveSessionKeys(isk, sid);
    const bad = await deriveSessionKeys(new Uint8Array(randomBytes(64)), sid);
    expect(verifyConfirm(good.confirmS, Ya, Yb, confirmMac(bad.confirmS, Ya, Yb))).toBe(false);
  });
});

describe("sealed control messages", () => {
  test("round-trip", async () => {
    const k = await deriveSessionKeys(isk, sid);
    const ct = await sealControl(k, "s2r", 0, offer);
    expect(await openControl(k, "s2r", 0, ct)).toEqual(offer);
  });

  test("direction keys are isolated", async () => {
    const k = await deriveSessionKeys(isk, sid);
    const ct = await sealControl(k, "s2r", 0, offer);
    await expect(openControl(k, "r2s", 0, ct)).rejects.toBeInstanceOf(IntegrityError);
  });

  test("wrong seq, bit flip and truncation are rejected", async () => {
    const k = await deriveSessionKeys(isk, sid);
    const ct = await sealControl(k, "r2s", 4, { t: "accept" });
    await expect(openControl(k, "r2s", 5, ct)).rejects.toBeInstanceOf(IntegrityError);
    const flipped = Uint8Array.from(ct);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    await expect(openControl(k, "r2s", 4, flipped)).rejects.toBeInstanceOf(IntegrityError);
    await expect(openControl(k, "r2s", 4, ct.subarray(0, 10))).rejects.toThrow(/shorter than tag/);
  });

  test("malformed seq or ct from the server is IntegrityError", async () => {
    const k = await deriveSessionKeys(isk, sid);
    const ct = await sealControl(k, "s2r", 0, { t: "accept" });
    for (const seq of [-1, 1.5, Number.NaN, 2 ** 53, Number.POSITIVE_INFINITY]) {
      await expect(openControl(k, "s2r", seq, ct)).rejects.toBeInstanceOf(IntegrityError);
    }
    const notBytes = "AAAA" as unknown as Uint8Array; // test-only: untyped JSON input
    await expect(openControl(k, "s2r", 0, notBytes)).rejects.toBeInstanceOf(IntegrityError);
    expect(() => new SeqTracker("s2r").accept(Number.NaN)).toThrow(IntegrityError);
  });

  test("SeqTracker numbers outgoing and rejects replay and skip", () => {
    const out = new SeqTracker("s2r");
    expect([out.next(), out.next(), out.next()]).toEqual([0, 1, 2]);
    const inc = new SeqTracker("s2r");
    inc.accept(0);
    inc.accept(1);
    expect(() => inc.accept(1)).toThrow(IntegrityError); // replay
    expect(() => inc.accept(3)).toThrow(IntegrityError); // skip
    expect(() => inc.accept(0)).toThrow(expect.objectContaining({ code: "INTEGRITY" }));
    inc.accept(2);
  });
});

describe("LAN handshake tags (amendment 1)", () => {
  const Ns = new Uint8Array(randomBytes(16));
  const Nr = new Uint8Array(randomBytes(16));

  test("tags verify with the right key and nonces", async () => {
    const { lan } = await deriveSessionKeys(isk, sid);
    expect(verifyLanTagR(lan, Ns, Nr, lanTagR(lan, Ns, Nr))).toBe(true);
    expect(verifyLanTagS(lan, Nr, Ns, lanTagS(lan, Nr, Ns))).toBe(true);
  });

  test("reflection: an r tag never verifies as s, even with nonces swapped", async () => {
    const { lan } = await deriveSessionKeys(isk, sid);
    const tagR = lanTagR(lan, Ns, Nr);
    expect(verifyLanTagS(lan, Nr, Ns, tagR)).toBe(false);
    expect(verifyLanTagS(lan, Ns, Nr, tagR)).toBe(false);
  });

  test("wrong LAN key is rejected", async () => {
    const { lan } = await deriveSessionKeys(isk, sid);
    const other = await deriveSessionKeys(new Uint8Array(randomBytes(64)), sid);
    expect(verifyLanTagR(lan, Ns, Nr, lanTagR(other.lan, Ns, Nr))).toBe(false);
  });
});

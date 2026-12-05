import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  calculateGenerator,
  CPaceError,
  cpaceStart,
  deriveIsk,
  generatorString,
  lvCat,
  prependLen,
  scalarFromBytes,
  scalarMultVfy,
  transcriptIr,
  transcriptOc,
} from "./cpace.ts";
import V from "./vectors.json";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const bin = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const sha512 = (b: Uint8Array) => createHash("sha512").update(b).digest("hex");
const enc = (s: string) => new TextEncoder().encode(s);

const prs = bin(V.PRS), ci = bin(V.CI), sid = bin(V.sid);
const ADa = bin(V.ADa), ADb = bin(V.ADb);
const ya = scalarFromBytes(bin(V.ya)), yb = scalarFromBytes(bin(V.yb));

describe("draft-21 A.1 helpers", () => {
  test("prepend_len / lv_cat", () => {
    expect(hex(prependLen(new Uint8Array(0)))).toBe("00");
    expect(hex(prependLen(enc("1234")))).toBe("0431323334");
    expect(hex(prependLen(new Uint8Array(128))).slice(0, 4)).toBe("8001");
    expect(hex(lvCat(enc("1234"), enc("5"), new Uint8Array(0), enc("678")))).toBe("043132333401350003363738");
  });
});

describe("draft-21 B.3 ristretto255/SHA-512", () => {
  test("B.3.1 generator_string, hash, g", () => {
    const gs = generatorString(prs, ci, sid);
    expect(hex(gs)).toBe(V.generator_string);
    expect(sha512(gs)).toBe(V.generator_hash);
    expect(hex(calculateGenerator(prs, ci, sid).toBytes())).toBe(V.g);
  });

  test("B.3.2/B.3.3 Ya, Yb", () => {
    expect(hex(cpaceStart({ prs, ci, sid, ad: ADa }, ya).y)).toBe(V.Ya);
    expect(hex(cpaceStart({ prs, ci, sid, ad: ADb }, yb).y)).toBe(V.Yb);
  });

  test("B.3.4 K from both sides", () => {
    expect(hex(scalarMultVfy(ya, bin(V.Yb)))).toBe(V.K);
    expect(hex(scalarMultVfy(yb, bin(V.Ya)))).toBe(V.K);
  });

  test("B.3.5 transcript_ir and ISK_IR (both roles)", () => {
    const t = transcriptIr(bin(V.Ya), ADa, bin(V.Yb), ADb);
    expect(hex(t)).toBe(V.transcript_ir);
    expect(hex(deriveIsk(sid, bin(V.K), t))).toBe(V.ISK_IR);
    const a = cpaceStart({ prs, ci, sid, ad: ADa }, ya);
    const b = cpaceStart({ prs, ci, sid, ad: ADb }, yb);
    expect(hex(a.finish(b.y, ADb, "initiator"))).toBe(V.ISK_IR);
    expect(hex(b.finish(a.y, ADa, "responder"))).toBe(V.ISK_IR);
  });

  test("B.3.6 transcript_oc and ISK_SY (both sides)", () => {
    const t = transcriptOc(bin(V.Ya), ADa, bin(V.Yb), ADb);
    expect(hex(t)).toBe(V.transcript_oc);
    expect(hex(transcriptOc(bin(V.Yb), ADb, bin(V.Ya), ADa))).toBe(V.transcript_oc);
    expect(hex(deriveIsk(sid, bin(V.K), t))).toBe(V.ISK_SY);
    const a = cpaceStart({ prs, ci, sid, ad: ADa }, ya);
    const b = cpaceStart({ prs, ci, sid, ad: ADb }, yb);
    expect(hex(a.finish(b.y, ADb, "symmetric"))).toBe(V.ISK_SY);
    expect(hex(b.finish(a.y, ADa, "symmetric"))).toBe(V.ISK_SY);
  });

  test("B.3.7 optional session id output", () => {
    expect(sha512(new Uint8Array([...enc("CPaceSidOutput"), ...bin(V.transcript_ir)]))).toBe(V.sid_output_ir);
    expect(sha512(new Uint8Array([...enc("CPaceSidOutput"), ...bin(V.transcript_oc)]))).toBe(V.sid_output_oc);
  });

  test("B.3.10 scalar_mult_vfy valid input", () => {
    const s = scalarFromBytes(bin(V.scalar_mult_valid.s));
    expect(hex(scalarMultVfy(s, bin(V.scalar_mult_valid.X)))).toBe(V.scalar_mult_valid.out);
  });

  test("B.3.11 invalid and identity points give G.I and abort", () => {
    const s = scalarFromBytes(bin(V.scalar_mult_valid.s));
    const I = "00".repeat(32);
    expect(hex(scalarMultVfy(s, bin(V.invalid_Y1)))).toBe(I);
    expect(hex(scalarMultVfy(s, bin(V.invalid_Y2_identity)))).toBe(I);
    const a = cpaceStart({ prs, ci, sid, ad: ADa }, ya);
    expect(() => a.finish(bin(V.invalid_Y1), ADb, "initiator")).toThrow(CPaceError);
    expect(() => a.finish(bin(V.invalid_Y2_identity), ADb, "initiator")).toThrow(CPaceError);
  });
});

test("random scalars: wrong password gives different ISK, right password agrees", () => {
  const ad = { s: enc("nguirim-v1/s"), r: enc("nguirim-v1/r") };
  const a = cpaceStart({ prs: enc("apple-river"), ci, sid, ad: ad.s });
  const b = cpaceStart({ prs: enc("apple-river"), ci, sid, ad: ad.r });
  const c = cpaceStart({ prs: enc("apple-rivet"), ci, sid, ad: ad.r });
  expect(hex(a.finish(b.y, ad.r, "initiator"))).toBe(hex(b.finish(a.y, ad.s, "responder")));
  expect(hex(a.finish(c.y, ad.r, "initiator"))).not.toBe(hex(c.finish(a.y, ad.s, "responder")));
});

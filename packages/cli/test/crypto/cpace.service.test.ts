import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  AD_RECEIVER,
  AD_SENDER,
  CPaceError,
  calculateGenerator,
  channelId,
  cpaceStart,
  deriveIsk,
  generatorString,
  lvCat,
  prependLen,
  scalarFromBytes,
  scalarMultVfy,
  transcriptIr,
  transcriptOc,
} from "../../src/crypto/cpace.service.ts";
import V from "./cpace.vectors.json";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const bin = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const sha512 = (b: Uint8Array) => createHash("sha512").update(b).digest("hex");
const enc = (s: string) => new TextEncoder().encode(s);

const prs = bin(V.PRS),
  ci = bin(V.CI),
  sid = bin(V.sid);
const ADa = bin(V.ADa),
  ADb = bin(V.ADb);
const ya = scalarFromBytes(bin(V.ya)),
  yb = scalarFromBytes(bin(V.yb));

describe("draft-21 A.1 helpers", () => {
  test("prepend_len / lv_cat", () => {
    expect(hex(prependLen(new Uint8Array(0)))).toBe("00");
    expect(hex(prependLen(enc("1234")))).toBe("0431323334");
    expect(hex(prependLen(new Uint8Array(128))).slice(0, 4)).toBe("8001");
    expect(hex(lvCat(enc("1234"), enc("5"), new Uint8Array(0), enc("678")))).toBe(
      "043132333401350003363738",
    );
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
    expect(sha512(new Uint8Array([...enc("CPaceSidOutput"), ...bin(V.transcript_ir)]))).toBe(
      V.sid_output_ir,
    );
    expect(sha512(new Uint8Array([...enc("CPaceSidOutput"), ...bin(V.transcript_oc)]))).toBe(
      V.sid_output_oc,
    );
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

describe("nguirim usage (random scalars)", () => {
  const ci2 = channelId("42");
  const start = (pw: string, ad: Uint8Array, c = ci2) =>
    cpaceStart({ prs: enc(pw), ci: c, sid, ad });

  test("channelId is lv_cat(nguirim-v1, nameplate) and ADs are the v1 constants", () => {
    expect(hex(ci2)).toBe(hex(lvCat(enc("nguirim-v1"), enc("42"))));
    expect(new TextDecoder().decode(AD_SENDER)).toBe("nguirim-v1/s");
    expect(new TextDecoder().decode(AD_RECEIVER)).toBe("nguirim-v1/r");
  });

  test("same password agrees, different password does not", () => {
    const s = start("apple-river", AD_SENDER);
    const r = start("apple-river", AD_RECEIVER);
    const w = start("apple-rivet", AD_RECEIVER);
    const iskS = s.finish(r.y, AD_RECEIVER, "initiator");
    expect(iskS.length).toBe(64);
    expect(hex(iskS)).toBe(hex(r.finish(s.y, AD_SENDER, "responder")));
    const iskW = w.finish(s.y, AD_SENDER, "responder");
    expect(hex(s.finish(w.y, AD_RECEIVER, "initiator"))).not.toBe(hex(iskW));
  });

  test("different nameplate gives different ISK", () => {
    const s = start("apple-river", AD_SENDER);
    const r = start("apple-river", AD_RECEIVER, channelId("43"));
    const iskR = r.finish(s.y, AD_SENDER, "responder");
    expect(hex(s.finish(r.y, AD_RECEIVER, "initiator"))).not.toBe(hex(iskR));
  });

  test("unexpected peer AD or role aborts", () => {
    const s = start("apple-river", AD_SENDER);
    const r = start("apple-river", AD_RECEIVER);
    expect(() => s.finish(r.y, AD_SENDER, "initiator")).toThrow(CPaceError); // reflected AD
    expect(() => s.finish(r.y, enc("other"), "initiator")).toThrow(CPaceError);
    expect(() => s.finish(r.y, AD_RECEIVER, "responder")).toThrow(CPaceError); // wrong role
    expect(() => r.finish(s.y, AD_RECEIVER, "responder")).toThrow(CPaceError);
  });
});

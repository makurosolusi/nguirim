/**
 * Golden fixtures recorded from the node:crypto implementation (see fixtures/golden.json
 * `recordedWith`). Any change here means a wire change: the ported code must reproduce them exactly.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { ControlMessage } from "@nguirim/shared";
import {
  AD_RECEIVER,
  AD_SENDER,
  channelId,
  cpaceStart,
  scalarFromBytes,
} from "../../cli/src/crypto/cpace.service.ts";
import {
  confirmMac,
  deriveSessionKeys,
  lanTagR,
  lanTagS,
  openControl,
  sealControl,
} from "../../cli/src/crypto/session-keys.service.ts";
import { createOpenStream, createSealStream } from "../../cli/src/crypto/stream-aead.service.ts";
import G from "./fixtures/golden.json";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const bin = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
const I = G.inputs;
const sid = bin(I.sid);
const ci = channelId(I.nameplate);
const RECORD_SIZE_PLUS_ONE = 65537;
const bigPlain = Uint8Array.from({ length: RECORD_SIZE_PLUS_ONE }, (_, i) => (7 + i) & 0xff);
const bigWire = new Uint8Array(
  await Bun.file(`${import.meta.dir}/fixtures/stream-2rec.bin`).bytes(),
);

const pipe = async (input: Uint8Array, ts: TransformStream<Uint8Array, Uint8Array>) =>
  new Uint8Array(await new Response(new Blob([input]).stream().pipeThrough(ts)).arrayBuffer());

describe("golden fixtures (node:crypto wire bytes)", () => {
  const a = cpaceStart(
    { prs: bin(I.prs), ci, sid, ad: AD_SENDER },
    scalarFromBytes(bin(I.scalarA)),
  );
  const b = cpaceStart(
    { prs: bin(I.prs), ci, sid, ad: AD_RECEIVER },
    scalarFromBytes(bin(I.scalarB)),
  );

  test("CPace points and ISK", () => {
    expect(hex(a.y)).toBe(G.cpace.ya);
    expect(hex(b.y)).toBe(G.cpace.yb);
    expect(hex(a.finish(b.y, AD_RECEIVER, "initiator"))).toBe(G.cpace.isk);
    expect(hex(b.finish(a.y, AD_SENDER, "responder"))).toBe(G.cpace.isk);
  });

  test("session keys, confirm MACs and LAN tags", async () => {
    const k = await deriveSessionKeys(bin(G.cpace.isk), sid);
    expect(Object.fromEntries(Object.entries(k).map(([n, v]) => [n, hex(v)]))).toEqual(G.keys);
    expect(hex(confirmMac(k.confirmS, a.y, b.y))).toBe(G.confirmS);
    expect(hex(confirmMac(k.confirmR, a.y, b.y))).toBe(G.confirmR);
    expect(hex(lanTagR(k.lan, bin(I.ns), bin(I.nr)))).toBe(G.lanTagR);
    expect(hex(lanTagS(k.lan, bin(I.nr), bin(I.ns)))).toBe(G.lanTagS);
  });

  test("sealed control messages both directions", async () => {
    const k = await deriveSessionKeys(bin(G.cpace.isk), sid);
    const offer = I.offer as ControlMessage;
    expect(hex(await sealControl(k, "s2r", 0, offer))).toBe(G.sealedOfferS2r0);
    expect(hex(await sealControl(k, "r2s", 3, { t: "accept" }))).toBe(G.sealedAcceptR2s3);
    expect(await openControl(k, "s2r", 0, bin(G.sealedOfferS2r0))).toEqual(offer);
    expect(await openControl(k, "r2s", 3, bin(G.sealedAcceptR2s3))).toEqual({ t: "accept" });
  });

  test("stream seal reproduces header and records", async () => {
    const isk = bin(G.cpace.isk);
    const salt = bin(I.salt);
    const seal = (p: Uint8Array) => pipe(p, createSealStream(isk, BigInt(p.length), salt));
    expect(hex(await seal(new Uint8Array(0)))).toBe(G.stream.empty);
    expect(hex(await seal(bin(G.stream.smallPlain)))).toBe(G.stream.small);
    const big = await seal(bigPlain);
    expect(createHash("sha256").update(big).digest("hex")).toBe(G.stream.twoRecordsSha256);
    expect(hex(big)).toBe(hex(bigWire));
  });

  test("stream open accepts node-sealed bytes", async () => {
    const isk = bin(G.cpace.isk);
    const open = (w: Uint8Array, n: number) => pipe(w, createOpenStream(isk, BigInt(n)));
    expect((await open(bin(G.stream.empty), 0)).length).toBe(0);
    expect(hex(await open(bin(G.stream.small), 17))).toBe(G.stream.smallPlain);
    expect(hex(await open(bigWire, RECORD_SIZE_PLUS_ONE))).toBe(hex(bigPlain));
  });
});

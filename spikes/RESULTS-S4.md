# Spike S4: CPace draft-21 B.3 vectors with @noble/curves ristretto255

**Result: PASS.** Every ristretto255/SHA-512 vector in draft-irtf-cfrg-cpace-21 Appendix B.3 reproduces byte for byte.

## Versions (checked 2026-12-06)
- Draft: draft-irtf-cfrg-cpace-21 (April 2026). The datatracker lists no newer version.
- `@noble/curves` 2.4.0 (current npm `latest`; pinned exactly in `cpace/package.json`). It pulls in `@noble/hashes` 2.4.0, which the spike does not import.
- Bun 1.4.2. SHA-512 comes from `node:crypto` `createHash` (sync, native), so no extra dependency.

## Vectors (`cpace/vectors.json`, decoded from the draft's own base64 JSON blocks so nothing was retyped by hand)
| Vector | Result |
|---|---|
| A.1 prepend_len / lv_cat | PASS |
| B.3.1 generator_string (170 B, ZPAD 100), SHA-512 hash, encoded g | PASS |
| B.3.2 Ya from ya, ADa | PASS |
| B.3.3 Yb from yb, ADb | PASS |
| B.3.4 K = scalar_mult_vfy(ya,Yb) = scalar_mult_vfy(yb,Ya) | PASS |
| B.3.5 transcript_ir, ISK_IR (via the primitives and via `finish` as initiator and as responder) | PASS |
| B.3.6 transcript_oc (in both argument orders), ISK_SY (both sides `symmetric`) | PASS |
| B.3.7 optional sid output (ir and oc) | PASS |
| B.3.10 scalar_mult_vfy with valid input | PASS |
| B.3.11 Y_i1 (invalid encoding) and Y_i2 (identity) return G.I, and `finish` throws `CPaceError` | PASS |

`bun test` in `spikes/cpace`: 10 pass, 0 fail, 29 expect() calls. One more test, outside the vectors, uses random scalars: the same password gives the same ISK on both sides and a wrong password gives different ISKs.

## noble v2 API notes
- Import paths need the `.js` suffix: `import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js"` and `import { bytesToNumberLE } from "@noble/curves/utils.js"`.
- Point class: `ristretto255.Point` (v1's `RistrettoPoint` export is gone). Use `Point.fromBytes(u8)`, `.toBytes()`, `.multiply(bigint)`, `Point.ZERO` and `.is0()`.
- CPace's element derivation is **`ristretto255_hasher.deriveToCurve(64 bytes)`** (the RFC 9496 one-way map). Do **not** use `hashToCurve`: it runs expand_message_xmd with an RFC 9380 DST first, which gives a different g. In the types `deriveToCurve` is optional (`?`), so it needs `!`.
- `Point.fromBytes` throws on non-canonical or invalid encodings. All-zero bytes decode to `ZERO` without throwing, so the identity check has to be done separately on K. `scalarMultVfy` maps a decode error to G.I as the draft requires, and `finish` aborts on G.I.
- `multiply` rejects 0 and anything ≥ the group order. The draft's sample_scalar (32 random bytes, bits ≥ 252 cleared) always lands below the order, so no reduction is needed. A zero scalar throws.

## Recommendation for T1
- Lift `spikes/cpace/cpace.ts` into `crypto/cpace.service.ts` almost unchanged. Keep `vectors.json` and the test as T1's regression suite.
- Interface after amendment 12: `cpaceStart({prs, ci, sid, ad})` with `ad` set to the constants `"nguirim-v1/s"` / `"nguirim-v1/r"`. The sender calls `finish(peerY, ADr, "initiator")` and the receiver calls `finish(peerY, ADs, "responder")`. The test-only `scalar` parameter can stay, or move behind a test seam.
- `ci = lvCat(utf8("nguirim-v1"), utf8(np))` uses the exported `lvCat`.
- ISK is 64 bytes. HKDF-SHA256 accepts it as ikm unchanged.

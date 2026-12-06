# Web crypto spikes S1 / S1b

Run: `bun spikes/web/crypto/s1-bundle-size.ts`, `bun spikes/web/crypto/s1b-aead-throughput.ts`
(S1 resolves `@noble/*` via a git-ignored `spikes/web/crypto/node_modules/@noble/{curves,hashes}` symlink into `node_modules/.bun`; recreate with `ln -s` if missing.)

## S1 - bundle size: PASS (large margin)
Minified, browser, gzip -9. Vite 8.4.1 lib build (es2022) and Bun.build 1.4.2.

| entry | Bun gz | Vite gz | Vite raw |
|---|---|---|---|
| crypto (ristretto255 + hasher + hkdf/hmac/sha256/sha512 + bytesToNumberLE) | 15.51 KB | **16.31 KB** | 49.9 KB |
| QR (vendored uqr `encode`) | 3.78 KB | **4.20 KB** | 13.8 KB |
| total | 19.11 KB | **20.22 KB** | 63.7 KB |

Limits: crypto <= 30 KB, total <= 60 KB. Remaining headroom for app code ~40 KB gz under the 60 KB budget; the 80 KB raise is not needed for crypto.

Versions / licences: @noble/curves 2.4.0 (MIT), @noble/hashes 2.4.0 (MIT, the version already in node_modules as the curves dep), uqr 0.1.3 (MIT, copyright Project Nayuki per its LICENSE; `npm view uqr` 2026-12-06).

Exact imports (smallest):
```ts
import { ristretto255, ristretto255_hasher } from "@noble/curves/ed25519.js"; // only home of ristretto255
import { bytesToNumberLE } from "@noble/curves/utils.js";
import { hmac } from "@noble/hashes/hmac.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { encode } from "./vendor/uqr.ts"; // named import, bundler drops render*
```
Traps: ristretto255 lives in `ed25519.js`, but the bundler tree-shakes the rest well: ristretto-only is 14.6 KB gz (Vite); merely also using `ed25519` (signatures) adds ~1.2 KB, so it's cheap but unneeded. hmac/hkdf/sha256 add only ~1.7 KB over ristretto alone. Don't import from the `@noble/curves` barrel or `index.js`. Caveat: probes assign to globalThis, so real app tree-shaking can only be smaller.

## S1b - AEAD throughput in Bun 1.4.2: PASS on the absolute criterion
512 MiB, 64 KiB records (`RECORD_SIZE`, packages/shared/src/protocol.constants.ts:11), 32-byte AAD, 12-byte counter nonce, second (warm) pass:

| | node:crypto | WebCrypto | WebCrypto vs node |
|---|---|---|---|
| encrypt | 3809 MiB/s | 2228 MiB/s | 71% slower in time (58% of throughput) |
| decrypt | 4914 MiB/s | 2491 MiB/s | 97% slower in time (51% of throughput) |

Pass rule is "WebCrypto >= 250 MB/s OR <= 20% slower": absolute holds ~9x over (2.2-2.5 GiB/s, far above any LAN/tunnel link), relative fails. Node-sealed record opened in WebCrypto (wire compatible, including appended 16-byte tag).
The stream AEAD (`stream-aead.service.ts:53,91,180`) hashes only the header with sha256, not the payload, so payload hashing is N/A; for reference noble sha256 147 MiB/s vs node 2203 MiB/s (irrelevant for headers).

## Recommendations
Track A (core): WebCrypto AES-GCM is fine as the single implementation; no `TransportEnv` AEAD injection needed, since CLI throughput is link-bound (LAN gigabit ~110 MiB/s << 2.2 GiB/s). Caveat: WebCrypto is async per record (8192 awaits per 512 MiB; this run's cost included), which fits TransformStream; keep node `createCipheriv` only if you want to avoid async. Port to core with noble: CPace (ristretto255, sha512), HKDF-SHA256, HMAC-SHA256, sha256 of the header (noble is plenty for tiny inputs); use `crypto.subtle` for AES-GCM and `crypto.getRandomValues` for randomness. Note CPace uses node sha512 on short strings, noble is fine.
Track C (QR): vendor uqr 0.1.3 `dist/index.mjs` (27 KB source, ~4.2 KB gz minified) into `src/app/vendor/uqr.ts` with its MIT LICENSE kept alongside (copy in `spikes/web/crypto/vendor/`); import only `encode`, render via own DOM view.

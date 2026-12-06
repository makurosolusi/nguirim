# Web client spikes — results (2026-12-06)

Plan: `PLAN/web-client-plan.md` §5. Details and numbers: `spikes/web/browser/RESULTS.md`, `spikes/web/crypto/RESULTS.md`.
Automation is Chromium only (owner: no playwright); Firefox and WebKit are manual / real-device checks.

| Spike | Question | Result | Key numbers / facts |
|---|---|---|---|
| S0 | CDP harness (replaces playwright) under `bun test` | PASS | launch + load + click + DOM + download + close 1.7-2.8 s; 208 lines, no dependency; skips without Chrome |
| S1 | gzip size of crypto + QR | PASS | crypto 16.3 KB, uqr 4.2 KB, total 20.2 KB (Vite 8); about 40 KB of the 60 KB budget is left for app code, so the 80 KB raise is not needed |
| S1b | WebCrypto AES-GCM vs node:crypto in Bun | PASS (absolute) | WebCrypto 2228/2491 MiB/s enc/dec vs node 3809/4914; ≥ 250 MB/s holds, ≤ 20 % slower does not. Decision: WebCrypto only, no node AEAD injection |
| S2 | SW stream download (Chromium) | PASS | 300 MiB hash match, RSS +110 MB flat; `controller.error()` → download `canceled`, no file left |
| S3 | WS subprotocol auth, old clients, cloudflared, CSP | PASS | Chrome + old header client OK, direct and via quick tunnel (wss); `connect-src 'self'` covers ws/wss |

## Decisions taken from the spikes
- Core crypto: noble (`@noble/curves/ed25519.js` ristretto255, `@noble/hashes` 2.4.0) + `crypto.subtle` AES-GCM for CLI and web alike.
- QR: vendor `uqr` 0.1.3 (MIT) with its licence.
- Server: Bun auto-echoes the **first** offered subprotocol, which would echo `bearer.<token>` when listed first. Always set
  `Sec-WebSocket-Protocol: nguirim.v1` explicitly (plain object headers) when offered; refuse with 400 when protocols are offered
  without `nguirim.v1`; never set it when nothing was offered (old CLIs fail on an unsolicited echo).
- Web download tier b: trigger via a hidden iframe to `/app/dl/<id>` (an `<a download>` click bypasses the SW in Chrome);
  SW takes the port from `event.ports[0]` and acks before the page navigates; pull-based backpressure.
- e2e paths need a leading `./` (`bun test ./packages/web/test/e2e`) because `bunfig.toml` sets `root = "packages"`.

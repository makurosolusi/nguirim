# nguirim web client — implementation plan (v0.1, 2026-12-06)

Author: architect, saved by manager · Status: approved by owner 2026-12-06 (answers at end of file); not yet implemented.
Concept + reviews: `RND/web-client.md`. Protocol: `docs/protocol.md`.

Goal: `/app/` sends and receives in the browser with no login, speaking the same protocol, running the
same core code and passing the same tests as the CLI. Web, CLI and phones interoperate.

Decisions (from the critic review): vanilla TS, in-house store-only zip, small vendored MIT QR (`uqr`),
Wake Lock when available, no WebRTC, no SRI, no footer hash, no whole-folder write via FS Access.
`Content-Type: application/json` on POST is **dropped** (would break installed CLIs; the Origin guard
already blocks cross-site browser POSTs). Strict CSP applies to `/app/` only.
Browser floor: iOS/Safari 17.4, Chrome 116, Firefox 124 (`AbortSignal.any`); older → "update your browser or use the CLI".

## 1. Layout — new `packages/core` (`@nguirim/core`), used by CLI and web, not the server

### 1a. Moves from `packages/cli/src` to `packages/core/src`
| From | To | Change |
|---|---|---|
| crypto/bytes.util.ts | same | add `b64`/`unb64` (replaces `Buffer`) |
| crypto/cpace.service.ts | same | `sha512` from `@noble/hashes`; `crypto.getRandomValues` |
| crypto/integrity.error.ts | same | — |
| crypto/session-keys.service.ts | same | HKDF/HMAC from `@noble/hashes`; AES-GCM via `crypto.subtle`; `equalBytes` |
| crypto/stream-aead.service.ts | same | async subtle AES-GCM; noble SHA-256 |
| transport/{transfer.error, chunk.reader, relay-http.client}.ts | same | — |
| transport/mailbox.client.ts | same | carries the stats close report |
| transport/handshake.service.ts | same | `Buffer` → `b64` |
| transport/relay-ws.client.ts | same | socket via `env.openSocket` |
| transport/channel.service.ts | same | LAN / forced transport / socket factory from `TransportEnv` |
| transport/session.service.ts (300 lines) | session/{send.service, receive.service, offer.check}.ts | split by side |
| archive/{archive.error, tar-format.constants, tar-reader.service}.ts | archive/ | — |
| archive/extract-policy.service.ts | same | `TextEncoder` length |
| archive/tar-writer.service.ts (pure part) | archive/tar-header.service.ts | CLI keeps the fs walk |
| — | index.ts | re-exports only |

Stays in CLI: `transport/lan.service.ts`, `archive/extract.service.ts`, fs half of tar writer, `io/*`, `update/*`.
New in CLI: `transport/transport.env.ts` (LAN port, `NGUIRIM_TRANSPORT`, WS with Authorization header so new
CLIs still work against old relays). Delete: `cli/src/io/transport.port.ts`.

### 1b. Web app (`packages/web/src/app/`)
| File | Responsibility |
|---|---|
| AppPage.tsx | static markup for every state, prerendered |
| main.ts | read `#code` + `replaceState` first, feature checks, register SW, wire controllers |
| send.controller.ts | files/text → offer + payload stream → `startSend` → view |
| receive.controller.ts | code input, `startReceive`, offer card, sink choice, Save/Decline |
| files.picker.ts | drop zone, input/`webkitdirectory`, `webkitGetAsEntry` walk |
| tar-files.service.ts | tar stream from browser `File`s via core `tar-header` |
| unpack.service.ts | tar → single file or zip stream; core path validation + collision tracker |
| zip-store.service.ts | store-only zip TransformStream, CRC-32, ≤65,535 entries, ≤4 GiB |
| download.service.ts | tier detection → `{writable, commit(), abort()}` |
| sw.ts | Service Worker (`/app/sw.js`, scope `/app/`), serves only `/app/dl/<id>` |
| view.ts | state machine via `hidden` / `textContent` |
| qr.view.ts | QR → SVG path via DOM (Trusted Types safe) |
| vendor/uqr.ts | vendored MIT QR encoder |
| lifecycle.service.ts | Wake Lock, `pagehide` keepalive DELETE, resume check |
| messages.ts | error code → plain web sentence |

## 2. Server / protocol changes
| Item | Behaviour | Old CLIs |
|---|---|---|
| WS token via subprotocol | accept `Authorization: Bearer` **or** `Sec-WebSocket-Protocol: nguirim.v1, bearer.<token>`; echo `nguirim.v1` only if offered; never echo the token; no query-string token | unchanged (S3 verifies) |
| Constants | `WS_SUBPROTOCOL`, `WS_BEARER_PREFIX` in shared | — |
| `/app` route | `GET /app` → 301 `/app/`; dir paths serve `index.html`; `/app/dl/*` → 404 (SW only) | — |
| Service Worker | `skipWaiting` + `clients.claim`; only registered `/app/dl/<id>`; no caching/offline | — |
| `/app/` headers | CSP `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types nguirim-sw` (one policy that only vouches for `/app/sw.js`; `'none'` made `serviceWorker.register()` throw) + COOP same-origin | — |
| All pages | `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` | — |
| Caching | hashed `assets/*` immutable 1 y; HTML + `sw.js` no-cache; `/v1` no-store | — |
| Cloudflare | README: turn off Rocket Loader, Email Obfuscation, Zaraz, Auto Minify | — |

## 3. UX flow
**Send:** idle (drop/pick/type/paste) → creating → waiting (code, link `/app/#code`, QR, Share/Copy, Cancel,
"Keep this tab open") → connected → sending (progress, ws/http badge) → done / error ("Start again").
Web sender posts `lan-hints{addrs:[]}`; close report inherited from core; `pagehide` keepalive DELETE;
> 2 GiB refused before creating a room.
**Receive:** idle (forgiving code input, prefilled from link) → tap **Receive** → joining → verifying → offer.
Text ≤ 1 MiB auto-accepted, shown via `textContent` + Copy; files show an offer card with **Save** / Decline
(Save is the gesture the save picker needs) → receiving → done / error.
**Share link:** `replaceState` first, prefill, focus Receive — **nothing joins on load**. Web Share or Copy; QR encodes the link.
**Backgrounding:** Wake Lock while waiting/transferring (re-requested on visible); core WS reconnect; room gone →
"The transfer stopped while this tab was in the background — start again."

| Download tier | When | On failure |
|---|---|---|
| a. FS Access | `showSaveFilePicker` (Chromium) | `writable.abort()` — no file left |
| b. SW stream | SW controller present | SW `controller.error()` → download marked failed |
| c. Blob | neither | object URL only after last record verified; offer > `BLOB_CAP_BYTES` (200 MB until measured) → "too big for this browser — use Chrome or the CLI" |
Several files/folder arrive as `<name>.zip` (> 65,535 entries → UNSAFE_ARCHIVE "use the CLI").

## 4. Budgets (gzip, enforced in `build.test.ts`)
Landing JS ≤ 25 KB (unchanged, loads nothing from the app) · App JS ≤ 60 KB · `sw.js` ≤ 4 KB · CSS ≤ 30 KB.
Expected: noble ristretto255+sha512 ~15-25, noble hashes ~2, core ~10, tar/zip/QR ~6, UI ~8 (S1 verifies).
Multi-page Vite build (`index.html`, `app/index.html`); SW via `Bun.build`. Crypto > 30 KB → `import()` lazily;
total still > 60 KB → owner question. Curve code is never hand-written.

## 5. Milestones and tracks
| Phase | Track | Starts after | Owns |
|---|---|---|---|
| M0 | S spikes S0-S3 | now | `spikes/web/**`, `spikes/RESULTS-W.md` |
| M1 | B server | stats merged, S3 | server `relay-ws.route.ts`, `api.http.ts`, `web.route.ts`, `origin.guard.ts`, server tests, shared `protocol.constants.ts`, `docs/protocol.md` |
| M1 | A core extraction | stats merged, S1b | `packages/core/**`, cli `crypto/transport/archive/**`, `send/receive.command.ts`, `io/transport.port.ts` (delete), cli tests, cli `package.json`, root `tsconfig.json` |
| M1 | C web shell | S0, S1, S2 | web `build.ts`, `package.json`, `src/app/{AppPage, view, qr.view, vendor/uqr, zip-store, download, sw, lifecycle, files.picker, messages}`, matching tests + `test/e2e/browser.harness.ts` |
| M2 | D integration | A, B, C merged | `src/app/{main, send.controller, receive.controller, tar-files, unpack}`, tests, `test/e2e/*.e2e.test.ts` |
| M3 | E docs + landing | D | README (web client + Cloudflare), CHANGELOG, Header/Hero "Use in browser" link, `RND/web-client.md` status |
Merge order: stats → B → A → C → D → E. Track A: golden fixtures from current node:crypto first, then pure
move (CLI green), then crypto port, then `TransportEnv` + session split; no CLI behaviour change.

| Spike | Question | Pass | Fallback |
|---|---|---|---|
| S0 | Playwright under `bun test` (chromium/firefox/webkit, fresh context each) | all launch+close < 30 s | `bunx --bun playwright test` for e2e |
| S1 | gzip size of ristretto255 + hashes + uqr | crypto ≤ 30 KB, total ≤ 60 KB | lazy chunk; owner question |
| S1b | WebCrypto AES-GCM vs node:crypto in Bun (512 MiB) | ≥ 250 MB/s or ≤ 20 % slower | inject node AEAD via `TransportEnv` |
| S2 | SW stream download 300 MB in 3 engines; hash; mid-stream error → failed; flat memory | all 3 | engine → tier c |
| S3 | protocol echo only when offered; 3 engines + old Bun client; via `cloudflared` quick tunnel; CSP `connect-src 'self'` covers wss | all pass | host-computed `connect-src`; raw Bun upgrade |

## 6. Tests
| Track | Tests |
|---|---|
| A | moved crypto vectors; golden fixtures both directions; `TransportEnv` defaults; existing CLI tests unchanged except imports |
| B | header-only ok; subprotocol ok + echo exactly `nguirim.v1`; token never echoed; none/bad → 401; foreign Origin → 403; `/app` redirect, CSP/headers, caching, `/app/dl/x` 404, embedded `app/` |
| C | zip CRC fixtures + parse-back, 65,536 refused; tier detection; picker walk; per-entry budgets, one script per HTML, no inline/external, `sw.js` present |
| D | tar round trip; unpack rejects zip-slip/bidi/duplicates; browser e2e below |

| e2e | Engines | Proof |
|---|---|---|
| web→CLI files+folder, text | all 3 | hashes match |
| CLI→web file, folder (zip) | all 3 | hash; zip parsed |
| web→web text, file | all 3 | equal |
| wrong code | chromium | both sides show sentence; room deleted |
| integrity failure (byte flipped) | chromium | tier a no file; tier b failure; tier c no URL |
| reduced capability | chromium | tier fallbacks; Blob cap message; WS close → HTTP |
| share link | chromium | zero `/v1` requests on load; hash cleared; prefilled |
| CSP | all 3 | no violations during a full transfer |

## 7. Risks
| Risk | Settled by |
|---|---|
| subprotocol echo breaks old CLIs | S3 + header-only test |
| WebCrypto slows CLI on LAN | S1b; inject node AEAD |
| noble over budget | S1; lazy chunk; owner question |
| partial file on disk | tier-specific abort + integrity e2e |
| Playwright on Bun | S0 fallback |
| fragment leak | `replaceState` first, no-referrer, single-use codes |
| bots open link | no auto-join; e2e asserts zero requests |
| Cloudflare script injection / stale cache | CSP, README note, hashed immutable assets |
| file moves collide with stats | A/B start after stats merges |
| token in proxy logs | headers not logged by default; per-room short-lived; documented |
| rollback | each track its own branch; B additive; A wire-identical (golden fixtures); `/app/` removable |

Real-device checks (owner): iPhone iOS 17.4+/26 (SW download, Blob cap, background resume — WebKit 308073,
Web Share, QR, Wake Lock); Android Chrome (save picker vs SW, background send, 1 GB memory); phone ↔ CLI via the tunnel.

## Questions for the owner
1. ~~Receiving files takes two taps~~ — **approved by owner 2026-12-06** (Receive, then Save; text one tap).
2. ~~Add `playwright`~~ — **rejected by owner 2026-12-06.** Browser e2e instead uses the locally installed Google Chrome,
   driven over the Chrome DevTools Protocol by a small in-repo harness (Bun WebSocket, no dependency, isolated temp profile).
   Chromium only in automation; Firefox and Safari are checked manually / on real devices. S0 becomes: prove the CDP harness
   can load a page, click, read the DOM and capture downloads; skipped (not failed) when Chrome is not installed.
3. ~~Raise the app budget if S1 requires it~~ — **approved by owner 2026-12-06**: up to 80 KB gzip max, rather than cut features.

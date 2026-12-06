# nguirim web client — concept (draft v0.1, next version)

Date: 2026-12-06 · Status: under discussion, not approved for implementation.
Builds on: `RND/concept.md`, `PLAN/v1-plan.md` (protocol §2), `docs/protocol.md`.

## Goal

People who can't or won't use a terminal send and receive from a browser — no login, no account,
no install — with the same ease as the CLI and the same end-to-end security. Web, CLI and phones
interoperate: send from the web, receive with `nguirim <code>`, and the other way round.

## Owner principles that apply

- Zero friction: no prompts, no scary warnings, one plain sentence on errors.
- Not paranoid, but secure: the relay never sees plaintext.
- Light and fast: landing page stays static; the app is one small island.
- No login, no user accounts, no server-side storage.

## User experience

One page at `/app` (landing page links to it: "Use in browser").

**Send**
1. Drop files/folders anywhere on the page, pick them, or paste/type text (or "paste clipboard").
2. The page shows the three-word code, a share link and a QR code, plus "Waiting for receiver…".
3. Progress bar and transport badge while sending; "Done" at the end. Closing the tab cancels.

**Receive**
- Type the code (same forgiving input as the CLI: case, separators, 1-typo autocorrect), or
- open the share link / scan the QR — the transfer starts immediately.
- Text appears with a Copy button. Files download (one file directly; several files/folder as a
  `.zip` built in the browser, or saved into a picked folder where the File System Access API exists).

**Share link:** `https://<relay>/app#sapi-jambu-kuda`. The fragment after `#` is never sent to the
server, so the code doesn't land in relay or Cloudflare logs. The page clears the fragment from the
address bar after reading it.

## Protocol and crypto (same as the CLI, no web-only variant)

- Same mailbox, CPace (ristretto255/SHA-512 on `@noble/curves`), HKDF key schedule, STREAM AEAD
  records (AES-256-GCM via WebCrypto), same endpoints and error codes.
- Transport: browser → WebSocket relay; HTTP chunk fallback. No LAN direct TCP (browsers can't).
  A web peer tells the CLI peer to skip LAN (`lan-hints` empty) so pairing doesn't wait.
- Later (phase 2): WebRTC DataChannel between two browsers on the same network for direct transfer.

## Code sharing

Move the pure parts of the CLI into `packages/shared` (or a new `packages/core`) so CLI and web run
the **same code and the same tests**: code parsing/autocorrect, CPace, session keys, STREAM AEAD,
mailbox/session client, relay WS/HTTP clients, tar writer/reader (stream-based, no `node:fs`).
Node-only parts (LAN TCP, fs extraction, clipboard tools, update) stay in `cli`.

## Files in the browser

- Upload streams from `File.stream()` — never the whole file in memory.
- Download: File System Access API (Chromium) or a Service Worker stream → disk, no memory cap.
  Without either (Safari/Firefox today?), fall back to an in-memory Blob with a lower cap and a clear
  message ("Files over 500 MB need Chrome or the CLI").
- Folders: drag-and-drop directory entries / `webkitdirectory` → tar stream on send. Receiving a
  folder: write into a picked directory (FS Access) or offer a `.zip`.

## Trust model (honest)

- The web app is only as trustworthy as the JS the server serves. Whoever controls the server could
  ship malicious JS. For a self-hosted personal relay that is acceptable; the CLI remains the option
  for users who don't want to trust served code.
- Mitigations: strict CSP (`default-src 'self'`, no inline script, no third-party), Subresource
  Integrity on the app bundle, the build version + bundle hash shown in the footer, reproducible build.
- No analytics, no cookies, no localStorage of codes or keys.

## Weight budget

- `/app` island: Preact (~4 KB) or vanilla TS — not full React. Target ≤ 60 KB gzip JS including
  crypto (`@noble/curves` subset) and QR generator. Landing page unchanged (static, ~2 KB JS).
- Lazy-load the app bundle only on `/app`.

## Open questions

1. Preact vs vanilla TS for `/app`?
2. Multi-file receive on browsers without FS Access: zip (needs a small zip writer, store-only) or
   one download per file?
3. QR: tiny in-house encoder vs a small library (licence, size)?
4. Should the web sender keep the tab's screen awake (Wake Lock API) during long transfers?
5. Phase 2 WebRTC: needs STUN (public Google/Cloudflare STUN = external request) — acceptable?

## Out of scope

Accounts, history, server-side storage/expiring links, upload-now-download-later, PWA install
(maybe later), mobile app wrappers.

## Critic review (2026-12-06) — verdict: sound with fixes

| # | Issue | Fix |
|---|---|---|
| 1 | Browser `WebSocket` can't send `Authorization`; relay reads only that header on upgrade | Accept token via `Sec-WebSocket-Protocol` (`nguirim.v1, bearer.<token>`) or first text frame ≤5 s; never in the query string |
| 2 | Auto-join from `/app#code` lets mail scanners / link-preview bots win CPace and take the file | No join on load: prefill the code, one tap on "Receive". Test: headless load sends no `/join` |
| 3 | Cross-site no-CORS `POST /v1/rooms` from any website can exhaust the ~309 nameplates (affects the **current** server too) | Reject foreign `Origin` on `/v1` and WS upgrade; require `Content-Type: application/json` on POST; no CORS headers |
| 4 | Cloudflare terminates TLS and can alter JS too; same-origin SRI and a self-reported hash prove nothing | State the trust model honestly; keep CSP (XSS); drop SRI + footer hash; publish bundle SHA-256 in releases |
| 5 | Unverified data could reach disk before the last record fails | FS Access `createWritable` + `abort()`; SW path `controller.error()`; Blob only after final tag verifies |
| 6 | Mobile backgrounding pauses long-poll/timers | Web Share API (stay in browser), wall-clock deadlines, resume on `visibilitychange`, "Keep this tab open" |
| 7 | Zip-slip moves to the user's unzip tool; XSS via names/text | Reuse CLI path validator from shared core; `textContent` only; Trusted Types CSP; show bidi chars |
| 8 | Cloudflare Rocket Loader / Email Obfuscation / Zaraz inject scripts; stale cache | Turn them off; hashed bundle names `immutable`, HTML `no-cache` |
| 9 | Fragment persists in history/sync | `replaceState` synchronously first; `Referrer-Policy: no-referrer`; codes are single-use anyway |
| 10 | No FS Access in Firefox / iOS Safari; iOS kills tabs well below 500 MB | Service Worker stream as main path where it works; iOS Blob cap ~200 MB (measure) |

Correction: no receiver→sender "skip LAN" signal is needed — a web receiver ignores hints and picks `ws`; a web sender posts `lan-hints{addrs:[]}`, which the CLI already accepts.

Cuts for web v1: WebRTC/STUN, whole-folder write via FS Access, SRI, footer hash, Preact.
Recommended answers: vanilla TS · in-house store-only zip (~150 lines, ≤65,535 entries, ≤2 GiB) · small MIT QR lib vendored · Wake Lock yes (feature-detected) · WebRTC deferred (own STUN on the relay if ever).

## Browser facts (analyst, 2026-12-06; caniuse live data unless noted)

| Topic | Fact | Confidence |
|---|---|---|
| Save to disk | `showSaveFilePicker` / FS Access pickers: **Chromium only** (Chrome/Edge 86+, Chrome Android). Not Firefox, not Safari/iOS | high |
| SW streaming download | Works in Safari 15.4+; iOS shows 0 KB until done (WebKit bug 258412, 2023, not retested on iOS 26) | medium |
| Blob memory cap | No documented limit; iOS kills tabs under memory pressure → measure on device | low |
| Upload | `File.stream()` everywhere (Safari 14.1+, iOS 14.5+); use `ws.send` + `bufferedAmount`; `WebSocketStream` is Chromium-only | high |
| Folders | `webkitGetAsEntry` drop everywhere; `webkitdirectory` desktop + iOS 18.4+; skip `getAsFileSystemHandle` | high |
| WebCrypto | SubtleCrypto (HKDF etc.) everywhere since Safari 11; AES-GCM/HMAC/SHA-512 assumed | medium |
| `@noble/curves` | MIT, audited (Trail of Bits Aug 2026); ristretto255 gzip size unknown → measure with the bundler | low |
| Zip / QR | `client-zip` MIT 2.6 KB gz, or in-house store-only (~150 lines); QR: `uqr` / nayuki (MIT) | medium |
| Preact | 11.3.0, ~5-7 KB gz with hooks; vanilla safer for budget | medium |
| Wake Lock | iOS 16.4+, Firefox 126+, Chrome; drops when hidden → re-request on `visibilitychange` | high |
| iOS background | WS + timers suspended; iOS 26.3 bug: new WebSocket stuck at readyState 0 after resume (WebKit 308073) | medium |
| Clipboard `readText` | All evergreen + iOS 13.4+, needs user gesture; prompt UX per browser not verified | medium/low |

Download tiers: (a) Chromium `showSaveFilePicker` → (b) Service Worker stream → (c) capped Blob.
Device tests needed before promising limits: iPhone (SW download, Blob cap, background resume), Android Chrome.

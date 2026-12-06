# nguirim web client — delivery report (2026-12-06)

Owner order (2026-12-06): "ya, mulai implementasi web client semuanya" (yes, start implementing the whole web client).
Plan: `PLAN/web-client-plan.md`. Spikes: `spikes/RESULTS-W.md`. Status: **done on local `main`**, nothing pushed, tagged or deployed.

## What shipped
- **`/app/` web client**: send files, folders or text from the browser (drop, pick or paste); the page shows the code, a share link (`/app/#code`) and a QR code. Receive by link or typed code: **Receive**, then **Save** for files (text needs one tap). Opening a link never joins by itself. Works with the CLI both ways and browser to browser.
- **`packages/core` (`@nguirim/core`)**: crypto (CPace on noble, HKDF/HMAC on `@noble/hashes`, AES-GCM on WebCrypto), mailbox, relay WS/HTTP clients, sessions split by side, tar header/reader and path policy. The CLI and the web run the same code. Golden fixtures from the old node:crypto code prove the wire bytes are identical, and old↔new CLI transfers pass over LAN, WS and HTTP.
- **Server**: WS token via `Sec-WebSocket-Protocol: nguirim.v1, bearer.<token>` (old header-only CLIs unchanged; token never echoed). `/app` → `/app/`, strict CSP + COOP on `/app/`, `no-referrer` + `nosniff` on all pages, immutable hashed assets, `/app/dl/*` 404.
- **Downloads**: tier a save picker (Chromium), tier b Service Worker stream (hidden iframe), tier c in-memory Blob capped at 200 MB. Every failure aborts the sink: no partial file, no object URL. Several files or a folder arrive as a store-only `.zip`.
- **Web sender** posts empty LAN hints and sends the same close report as the CLI (checked against `/v1/stats`).
- **Track E**: README (Use in the browser, Cloudflare settings, trust model), CHANGELOG `[Unreleased]`, "Use in browser" link in the landing header and hero.
- Fixed: "1 transfers in progress" on the live stats.

## Acceptance (Chromium, in-repo CDP harness, no new dependency)
| e2e row | Result |
|---|---|
| web → CLI files, folder, text | pass (hashes match) |
| CLI → web file, folder (zip parsed with `unzip`) | pass |
| web → web text, file (two tabs of one Chrome) | pass |
| wrong code | pass (both sides show the sentence; a later join gets 404) |
| integrity failure (byte flipped by a test proxy) | tier b `canceled` with no file; tier c no URL; tier a not automatable headless |
| reduced capability | pass (no SW/picker → Blob; Blob-cap sentence; WS closed → HTTP) |
| share link | pass (zero `/v1` requests on load, hash cleared, code prefilled) |
| CSP | pass (zero violations on every page during transfers) |
| Extra | Cancel in every waiting state, > 2 GiB refused before any request, close report reaches stats |

Compiled binary: `bun run build:binary:darwin-arm64 --raw` exits 0 (server 62.9 MB, CLI 64.9 MB). The built server serves `/app/` with the right headers, and web → CLI text and file plus CLI → web file pass with matching SHA-256, using both the bun CLI and the compiled CLI binary.

## Numbers
- Bundle sizes (gzip -9): app JS **39.2 KB** (budget 60; the 80 KB raise was not needed), landing JS 3.2 KB (budget 25, unchanged), `sw.js` 0.9 KB (budget 4), CSS 7.1 KB (budget 30). Raw `dist/` 264 KB.
- Tests on `main`: **508 pass, 0 fail**: cli 223, core 55, server 92, shared 28, web 92 (including 15 Chrome e2e), scripts 18. Before this work: 402. Typecheck, lint and `build:web` pass.
- 44 commits since `a501691`, one branch and worktree per track, each reviewed before merge.

## Decisions taken without the owner (recorded in the brain)
1. WebCrypto is the only AES-GCM, for the CLI too. S1b: 2.2 GiB/s, which meets the ≥ 250 MB/s bar but is about 45 % slower than node:crypto. It is far above any network link, so no node AEAD injection.
2. CSP gained `frame-src 'self'`. Without it the Service Worker download iframe is blocked (found in review).
3. `trusted-types 'none'` became `trusted-types nguirim-sw`: one policy that only vouches for `/app/sw.js`. `'none'` made `serviceWorker.register()` throw.
4. Server sets `Sec-WebSocket-Protocol: nguirim.v1` explicitly and refuses offers without it, because Bun echoes the first offered protocol, which could be the token.
5. `uqr` 0.1.3 (MIT) vendored with its licence. It is a 740-line third-party file, accepted as a vendored exemption from the file-size rule.
6. The root `test` script runs packages sequentially (`--sequential`). Same 22 s on this machine, and Chrome suites no longer stack with the relay suites on 8 GB.

## Deviations from the plan, with reasons
- `/app` redirects with **308** + `no-cache`, not 301: browsers cache 301 hard.
- **pagehide**: the sender aborts through core, and core's room DELETE now always uses `keepalive: true`. There is no separate lifecycle helper, because core does not expose the room token.
- **Background stop**: the "stopped while in the background" sentence is shown when a network or room-gone error follows a hidden tab. There is no separate room poll.
- Offer names that are not a single portable path segment, or that contain bidi controls, are refused on the offer card. The plan said to show bidi characters; refusing is safer.
- Core `relayFetch` uses `cache: "no-store"`. Without it, two tabs of one browser stalled on identical long-polls (real bug, found by the web↔web test).
- The sender waits up to 2 s for the receiver's sealed failure reason after a broken direct connection, so it reports the real cause. Mailbox and transport are unordered; now covered by deterministic tests and noted in CHANGELOG.
- Base64 decoding is stricter than node's; malformed input still ends as WRONG_CODE or INTEGRITY.
- The raw `dist/` cap in `build.test.ts` went from 250 to 300 KB (crypto). The gzip budgets are unchanged.
- The live-stats fix is a reword ("Transfers in progress: N"), not a pluralisation, because the number is filled in at runtime.
- The S0 spike proved the CDP harness instead of playwright (owner decision). Firefox and WebKit were not automated.
- Two track C commits carry a `Claude Sonnet 5.5` co-author trailer, the model that wrote them. They were not rewritten.

## Needs a real device (owner)
- iPhone (iOS 17.4+ / 26): Service Worker download (WebKit 258412 shows 0 KB until done), the real Blob cap (200 MB is a guess), background resume (WebKit 308073), Web Share, QR scan, Wake Lock.
- Android Chrome: save picker vs SW tier, background send, 1 GB memory.
- Firefox and Safari desktop: one full send and receive each.
- Phone ↔ CLI through the cloudflared tunnel or the real deployment.
- Tier a (save picker): integrity-failure abort leaves no file (cannot be automated headless).

## Open risks
- One 60 s hang of the SW e2e under heavy concurrent load was never reproduced. Related harness races were fixed: DevToolsActivePort read too early, and `goto` waiting forever on a navigation error. Root cause unknown; if it recurs, run with `--rerun-each` under stress.
- Trust model: the web app is only as trustworthy as the JS the relay serves (documented; the CLI stays the option).
- Cloudflare features that inject scripts (Rocket Loader, Email Obfuscation, Zaraz, Auto Minify) break `/app/` under the CSP. The README tells operators to turn them off.
- 17 stale worktrees from earlier sessions remain under `.claude/worktrees/`. They are untouched; cleanup is the owner's call.

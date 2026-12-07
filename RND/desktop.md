# nguirim desktop — concept and plan (v0.1)

Date: 2026-12-07 · Status: draft for owner decision, critic review folded in. No code yet.
Related: `RND/concept.md`, `docs/protocol.md`, `PLAN/web-client-report.md`.

## Why

nguirim has a CLI and a web app. Non-technical users will not install a CLI, and the web app cannot use
the local network: browsers cannot open raw TCP, so every browser transfer goes through the relay
(capped at 2 GB, limited by the Cloudflare link, and dead without internet). A desktop app gives these
users the CLI's strengths behind a window: LAN-direct speed, no browser memory caps, files saved
straight to disk, a tray icon, and Accept/Decline notifications.

Owner's intent (2026-12-07): bridge users who cannot use a CLI to a native desktop app, one of whose
benefits is using the local network.

## What already exists (and is reused)

- `packages/core`: the whole protocol (CPace, mailbox, LAN handshake, WS/HTTP relay, tar policy), shared
  by CLI and web. Wire bytes are pinned by golden fixtures.
- `packages/cli`: LAN direct over `node:net`, disk writes, extraction policy, self-update with minisign.
  Compiled with `bun build --compile --bytecode`: ~65 MB, ~10 ms cold start, 8 targets.
- `packages/web` `/app/`: vanilla TS UI, 39 KB gzip, shadcn neutral style, all send/receive states.

Today LAN direct still needs internet: the code exchange (PAKE) runs through the relay mailbox, and only
the data goes LAN-direct after `lan-hints` (protocol §5, §7.1). True offline LAN is new work (Phase 3).

## Recommended approach

**A Tauri v2 shell around the existing CLI binary, talking over stdio. Built in phases.**

1. **Bridge** (`nguirim bridge`): a new CLI subcommand that exposes the existing send/receive sessions
   as JSON-lines messages on stdin/stdout (start send, offer, accept/decline, progress, done, error). It
   is the only new protocol-side code and reuses core and the CLI's disk/LAN code unchanged. stdio only:
   no port, no token, nothing another process or website can reach.
2. **Desktop app**: a Tauri v2 shell (system webview) that bundles the same CLI binary as a sidecar and
   spawns `nguirim bridge` per transfer (~10 ms cold start), so the idle app is just the shell. Adds tray,
   drag-and-drop with real paths, notifications, installer, auto-update.
3. **Offline code transfer**: when the relay is unreachable, the same code works over the local network
   with no internet (discovery announces only the public word 1; PAKE runs peer-to-peer).
4. **OS integration**: "Send with nguirim" in Finder/Explorer, launch at login.
5. **Deferred**: codeless "nearby devices" and remembered devices (a second authentication system; the
   code already works). Design notes kept below so it can be priced later.

**Dropped after review: a `nguirim app` localhost-UI phase.** A browser tab cannot hand over file paths,
so it would not prove the drag-drop UX, while a loopback WebSocket that can read any file and write to
disk is the most powerful surface in the system, guarded only by a token (DNS rebinding, other local
processes). The bridge is tested with a JSON-lines script instead.

### Shell comparison (sources checked 2026-12-07)

| Option | Fit with our TS core | Size / idle RAM / start | Tray, notification actions, drag-drop | Updater and signing | Maturity |
|---|---|---|---|---|---|
| Localhost UI (`nguirim app`, dropped) | CLI as-is + bridge | +0 MB, ~10 ms | none (a browser tab) | `nguirim update` (minisign) | n/a; needs Host/Origin checks + token (DNS rebinding, CSRF) [1] |
| **Tauri v2** 2.13.0 (2026-11-28) + Bun sidecar | sidecar via `externalBin`, stdio [2] | shell few MB + 65 MB sidecar; benchmark app 57 MB / 109 MB / 311 ms [3] | tray (Linux: menu only, no click) [4]; notification actions on desktop since plugin 2.6.0 (Oct 2026) [5]; drag-drop gives real paths | mandatory-signed updater, static `latest.json` on GitHub Releases, verified with `minisign_verify` [6] | stable v2 line, release every few weeks |
| Electrobun 2.0.8 (2026-12-01) | Bun main process imports core directly | Bun exe 63-118 MB; only benchmark is a CEF build: 418 MB / 208 MB / 773 ms [3][7] | notifications have no action buttons; no click events on Win/Linux; context menu mac/Win only [8] | bsdiff + hashes, **no signatures** [9]; Windows signing experimental [10] | 2.0 since 2026-08; daily betas; maintainer offers no PR review |
| Wails v3 | Go: rewrite core or sidecar (Tauri's cost without its ecosystem) | not measured | not checked | not checked | v3.1.0 "Latest" vs docs "Beta" (conflict) [11] |
| Electron | runs TS core in Node | 323 MB / 128 MB / 273 ms (single benchmark) [3] | full | electron-updater | mature; heaviest |

Bun has no built-in desktop window: `Bun.WebView` is headless [12]. Deno Desktop has no Windows
auto-update and does not fit a Bun core.

**Why Tauri:** the only option with documented desktop notification actions, drag-drop with file paths,
a signed updater on GitHub Releases, and first-class Windows/Linux. The sidecar keeps one implementation
of the protocol (no Rust port). Electrobun fits our TS best but loses on the two things the UX depends
on: Accept/Decline notifications and a signed updater. Revisit Electrobun in mid-2027.

**Cost of Tauri:** a Rust toolchain and per-OS CI runners; the app is ~65 MB of sidecar plus the shell.
Tauri loading a loopback server from the sidecar was rejected: it brings back the localhost attack
surface that stdio avoids.

## Product shape (Phase 2)

- **Main window** = the `/app` UI with desktop capabilities switched on: files picked or dropped are paths
  (no browser upload), saves go to the download folder, no 200 MB cap, transport shows "Local network"
  when LAN-direct wins.
- **Tray icon**: Send files…, Receive with code…, Open, Quit. Closing the window keeps the tray; the
  webview is destroyed when hidden to free RAM.
- **Receive**: typing a code shows the same offer card as the web (name, size, sender) with Accept/Decline.
  Nothing is written before Accept.
- **Notifications**: transfer finished (click opens the folder). Accept/Decline always lives in the app
  window; notification action buttons are a bonus where the OS supports them.
- **Transport shown honestly**: "Local network" or "Via relay". If LAN was expected but blocked, say why
  ("Your firewall blocked the local network; sent via relay").
- **No internet (Phase 2)**: "No internet. Both devices need internet until offline mode is available."
  The same sentence covers the relay being down. Phase 3 replaces this with the offline path.
- **Onboarding (first run)**: a short screen that triggers the macOS Local Network prompt and the Windows
  firewall prompt up front, from the sidecar itself (the process that dials), then checks the permission
  took. Otherwise the first LAN transfer fails quietly: macOS adds an app to the Local Network list only
  after its first attempt, which fails with "no route to host" [23].
- **Download folder**: the OS Downloads folder by default (no extra `nguirim/` subfolder); same "new
  subfolder for multi-file" rule as the CLI. Changeable in Settings.
- **Settings** (one small page): download folder, launch at login (off by default), relay URL (hidden
  under Advanced).
- English UI, codes stay Indonesian animal words, plain shadcn neutral style, the same copy as `/app`.

## Local network (Phase 3)

Goal: two machines on the same Wi-Fi transfer with **no internet**, using the same three-word code.

**Discovery.** LocalSend-style UDP multicast on a group in `224.0.0.0/24` with a direct-scan fallback,
using `Bun.udpSocket` (has broadcast and multicast membership) [13]. Skip mDNS: the main JS library
(`multicast-dns`) has had no release in ~4 years [14], and sharing port 5353 with the OS responder is
unverified in Bun. Needs a spike on macOS, Windows and Linux.

**Offline code transfer (Phase 3a, the secure core).** When the relay is unreachable, the sender picks
the code locally, listens on TCP and announces word 1 (the nameplate) in the clear. Word 1 is public,
exactly as it is on the relay; hashing it would hide nothing (183 choices). The password words are never
sent. The receiver finds the announce, connects, and runs the same `pake`/`confirm`/`offer` messages as
§5 over the socket instead of the mailbox, then §6-7.1 as today. Authentication still comes from the
code, so a spoofed announce learns nothing.

The relay's one-guess rule (409 `ROOM_CLAIMED`) does not carry over by itself. The password is ~15 bits
(two words from 183), and without a relay:
- a LAN attacker could connect first to every announce and kill each session (DoS), and
- a spoofed announce with the same word 1 makes the receiver fail, and each retry against the still-waiting
  sender is another guess.

Rules: each code has a **total failure budget of 3**, counted on both sides. The sender keeps listening
after a failed attempt (so a racing attacker cannot kill it) but expires the code on the 3rd failure and
shows "Someone tried wrong codes — start again". A receiver that fails says "Ask for a new code". If
several announces carry the same word 1, the receiver tries them in turn within the same budget. Test:
an attacker script that always connects first; the honest transfer must still succeed or fail loudly.

**Nearby and remembered devices (Phase 3b, deferred).** Notes so it can be priced later, not a plan:
- Visibility like AirDrop: Off (default) or Visible for 10 minutes. Announces carry a chosen display
  name, never the OS username or hostname. Every send is an offer the receiver must accept.
- First contact always uses a code. A short "confirm these digits" check was rejected: a 4-digit hash of a
  DH key can be ground by a man in the middle in ~10^4 tries.
- "Remember this device": after a successful CPace run derive `HKDF(ISK, "nguirim/v1/pair")` as a 32-byte
  pairing secret, store it in the OS keychain, and use it as the CPace password next time. This reuses
  CPace and needs no new primitive or audit.
- Remembered devices must not broadcast a stable id (tracking across networks): use a rotating HMAC tag
  only paired peers recognise. A stolen laptop is handled by each peer choosing "Forget device"; there is
  no global revocation, and offers still need Accept.

**Network realities.** Guest Wi-Fi and many offices isolate clients; VPNs reroute traffic. The app then
says "Devices on this network can't see each other" and, when internet exists, uses the relay. macOS
15+ asks for Local Network permission for GUI apps (CLI tools from Terminal are exempt); tracking uses
the code signature, so an ad-hoc-signed app may be asked repeatedly [15], and traffic from a spawned
child process does not always register the parent app [23]. Windows shows a firewall "Allow access"
prompt on first listen, naming the sidecar exe; new Wi-Fi networks default to Public, and a per-user
install cannot pre-add a firewall rule (that needs admin) [16].

## Distribution

| Platform | Format | Signing | If unsigned |
|---|---|---|---|
| macOS | `.app` in a per-architecture DMG (a universal build doubles the 65 MB sidecar) + `.app.tar.gz` for the updater | Apple Developer Program US$99/year, notarised; the Bun sidecar needs the hardened runtime and `allow-jit` entitlement, with no tested recipe yet (spike S6) [17][24] | blocked; users must go to System Settings > Privacy & Security > Open Anyway (the right-click bypass was removed in Sequoia) [18]. Not acceptable for non-technical users. |
| Windows | NSIS installer `.exe` | Azure Artifact Signing is **not available** to individuals outside the US/Canada (Indonesia excluded) [19]; options: Microsoft Store (free for individuals, Store signs) [20], an OV certificate (~US$220-690/year, hardware key) | SmartScreen "More info > Run anyway". Workable but scary. |
| Linux | AppImage (+ `.deb` later) | none needed | works |

**Auto-update:** Tauri's updater reads `latest.json` from GitHub Releases and verifies a minisign-style
signature. Use a separate Tauri updater key (do not reuse the CLI key until byte-compatibility with
`minisign -V` is proven by a spike). The bundled sidecar is updated with the app; the app disables the
CLI's own `nguirim update` for its sidecar copy, so there is one update path per install. Losing the
updater key means installed apps can never update again: keep an offline backup and write a rotation
plan before the first release.

## OS integration (Phase 4)

- **macOS**: a Services/Quick Action entry ("Send with nguirim") via `NSServices` works for a non-App-Store
  app [21]; skip the Share extension (sandboxed extension, more work). Launch at login via `SMAppService`.
- **Windows**: classic registry verb under `HKCU\Software\Classes\*\shell` (appears under "Show more
  options" on Windows 11). The top-level Windows 11 menu needs `IExplorerCommand` + a signed sparse
  package [22]; only after signing is solved. Launch at login via the `HKCU\...\Run` key.
- **Linux**: `.desktop` file actions and XDG autostart.
- All of these run `nguirim-desktop --send -- <paths>`, handed to the running instance (single-instance).
  Because any local process can run that command, `--send` only pre-fills the send sheet: it never
  starts a transfer or picks a target by itself. Tests: a path starting with `-`, a symlink.

## Phased plan

| Phase | Deliverable | Main tasks | Exit check |
|---|---|---|---|
| 0. Spikes (3-4 days) | answers, no product code | S1 Tauri sidecar build for 6 targets + stdio round trip + cold start incl. WebView2; S2 Accept/Decline notification on macOS 26, Win 11, Ubuntu; S3 `Bun.udpSocket` multicast on the 3 OSes incl. coexistence with mDNSResponder/Avahi and an AP-isolated network; S4 `tauri signer` signature vs `minisign -V`; S5 macOS Local Network prompt for the sidecar child process, ad-hoc vs Developer ID; S6 sign + notarise the Bun sidecar inside the `.app`, launch on a clean macOS 26 | each spike written up in `spikes/RESULTS-D.md`; S1, S5, S6 must pass before Phase 2 |
| 1. Bridge | `nguirim bridge` subcommand | JSON-lines over stdio for send/receive/accept/decline/progress/cancel; versioned messages; `/app` capability flag for path-based send and disk receive | a JSON-lines test script drives CLI↔bridge transfers over LAN, WS and HTTP, including a 5 GB file and cancel |
| 2. Desktop app v0.1 | installers for macOS (per arch), Windows, Linux | Tauri shell, sidecar per transfer, tray, drag-drop, finished-notification, onboarding probe, transport/firewall hints, no-internet copy, settings, single instance, updater, CI release job | budgets below met; install → send → receive by a non-technical tester without help |
| 3. Offline code transfer (3a) | same code, no internet | P2P rendezvous over TCP reusing §5 messages; UDP announce of word 1; failure budget of 3 | two laptops on a router with WAN unplugged; attacker-connects-first script, spoofed announce and wrong code all fail safely |
| 4. OS integration | "Send with nguirim", launch at login | Services entry, registry verb, `.desktop` actions, pre-fill-only `--send` | right-click a file → send sheet opens pre-filled on each OS |

Phase 3b (nearby and remembered devices) is deferred and unpriced.

**Budgets (Phase 2):**
- Download: ≤ 45 MB per platform and architecture (sidecar compressed + shell). Installed: ≤ 100 MB.
- Idle RAM in tray with window closed: ≤ 40 MB (shell only; the sidecar runs only during a transfer).
  With window open: ≤ 150 MB. Unmeasured on Windows/Linux; S1 confirms.
- Cold start to interactive window: ≤ 1 s on a 2020 laptop (WebView2 is the risk). Tray ≤ 300 ms.
- LAN throughput: within 10% of the CLI on the same machines.
- Zero network requests at idle (no telemetry, no polling).

## Risks

1. **Notification actions are unproven on all three desktops** (Tauri support is two months old; Windows
   needs an installed app; Linux depends on the notification daemon). Mitigation: Accept/Decline always
   lives in the app window. Spike S2.
2. **Signing cost and friction**: macOS needs US$99/year and an untested notarisation recipe for the Bun
   sidecar (S6); Windows signing for an Indonesian individual has no cheap path. Unsigned Windows works
   but scares users.
3. **macOS Local Network permission** can silently break the first LAN transfer, and may not attach to
   the sidecar child process. Mitigation: onboarding probe from the sidecar; spike S5.
4. **Offline PAKE guess economics**: ~15-bit password with no relay to enforce one guess. Mitigation: the
   failure budget of 3 per code, counted on both sides, with the sender surviving racing attackers.
5. **Two binaries to keep in step** (shell + sidecar): versioned bridge messages; the app checks the
   sidecar version on start. Updater key loss = no more updates; offline backup.
6. **Linux tray**: GNOME has no tray by default and Linux tray has no click events; the window stays the
   primary UI on Linux.
7. **Size**: the 65 MB sidecar dominates. Acceptable for v0.1; a Rust port of the protocol is not worth it.

## Open questions for the owner

1. **Should offline-with-code (Phase 3a) be in desktop v0.1?** Recommendation: yes, if spike S3
   (multicast on all three OSes) passes; the local network is the stated reason for the app. If S3 fails,
   ship Phase 2 first: it already sends the data over the LAN when both machines are on the same network,
   but needs internet for the code exchange.
2. **Pay Apple US$99/year for notarisation?** Recommendation: yes (after S6 passes); without it
   non-technical Mac users cannot open the app.
3. **Windows: Microsoft Store or unsigned download first?** Recommendation: unsigned NSIS download from
   GitHub for v0.1 (with a one-screen SmartScreen guide), and apply to the free Microsoft Store in
   parallel; buy an OV certificate only if Store eligibility fails and users complain.

Decided without asking (owner can override): codeless "nearby devices" is deferred; the localhost
`nguirim app` phase is dropped.

## Sources (accessed 2026-12-07)

1. NCC Group, Preventing DNS rebinding: https://github.com/nccgroup/singularity/wiki/Preventing-DNS-Rebinding-Attacks ; MCP SDK advisory GHSA-w48q-cv73-mx4w (2025-12-02)
2. Tauri sidecar: https://v2.tauri.app/develop/sidecar/
3. BetterStack, Tauri vs Electron vs Deno vs Electrobun (2026-07-20): https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/
4. Tauri system tray: https://v2.tauri.app/learn/system-tray/
5. Tauri notification plugin changelog: https://v2.tauri.app/release/notification/all-versions/
6. Tauri updater: https://v2.tauri.app/plugin/updater/
7. Electrobun v2 changelog: https://docs.electrobun.dev/electrobun/guides/changelog/v2-x/
8. Electrobun utils / tray / context menu APIs: https://docs.electrobun.dev/electrobun/apis/utils/
9. Electrobun updater: https://docs.electrobun.dev/electrobun/apis/updater/
10. Electrobun code signing: https://docs.electrobun.dev/electrobun/guides/code-signing/
11. Wails releases: https://github.com/wailsapp/wails/releases ; status: https://docs-preview.wails.io/status/
12. Bun WebView: https://bun.sh/docs/runtime/webview
13. Bun UDP: https://bun.sh/docs/runtime/networking/udp.md
14. multicast-dns on npm: https://npmjs.com/package/multicast-dns ; LocalSend protocol: https://github.com/localsend/protocol
15. Eclectic Light, Local network privacy is getting better (2026-10-22): https://eclecticlight.co/2026/10/22/local-network-privacy-is-getting-better/
16. Microsoft Q&A, firewall prompt: https://learn.microsoft.com/en-us/answers/a/7936929
17. Apple Developer enrollment: https://developer.apple.com/support/enrollment/
18. Apple, Gatekeeper changes in Sequoia: https://developer.apple.com/news/?id=saqachfa
19. Azure Artifact Signing quickstart (updated 2026-11-20): https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart
20. Microsoft Store developer account (2026-10-29): https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account
21. Apple Services overview: https://developer.apple.com/library/mac/documentation/Cocoa/Conceptual/SysServices/Articles/overview.html
22. Integrate a packaged app with File Explorer: https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/integrate-packaged-app-with-file-explorer

23. Apple TN3179, Understanding local network privacy: https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy ; Apple forums 765285, 776552
24. Bun, codesign a macOS executable: https://bun.com/docs/guides/runtime/codesign-macos-executable ; oven-sh/bun#7208

Unverified (resolve in Phase 0): Tauri RAM/size on Windows and Linux; Bun multicast and port reuse per OS;
Store eligibility from Indonesia; Apple price in IDR; Tauri signature byte-compatibility with minisign.

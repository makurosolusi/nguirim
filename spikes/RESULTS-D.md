# Desktop Phase 0 spikes (RND/desktop.md), results

Date: 2026-12-07. Machine: macOS 15.5 arm64, 8 GB RAM (heavily loaded: load average 4-7, ~82% RAM in use,
so all timings are pessimistic). Rust 1.99.1, Bun 1.4.2, Tauri 2.13.0 (stable; 3.0 is alpha only),
`tauri-plugin-shell` 2.6.0, `tauri-plugin-notification` 2.8.1.
Scope per owner: office-internal use only; S6 (signing/notarisation) and paid signing skipped.
Everything ran on this one machine. Windows/Linux runtime: **untested on this machine**.
Code: `spikes/desktop/` (all files marked `SPIKE: do not merge into packages/`). Branch `spike/desktop`.

| Spike | Result |
|---|---|
| S1 Tauri + sidecar + stdio round trip | **PASS** (cold-start budget not met on a loaded machine, see below) |
| S2 Accept/Decline notification | **PASS on macOS** (with caveats); Win/Linux unverified |
| S3 `Bun.udpSocket` discovery | **PARTIAL**: works on one host; cannot share port 5353; cross-host send not testable here |
| S4 Tauri signer vs our minisign key | **PARTIAL**: verify side compatible; `tauri signer sign` rejects our passwordless key |
| S5 Local Network prompt for the sidecar | **PASS** (prompt attributed to the app, not the sidecar; TCP-to-remote-host case untested) |
| S6 | skipped (owner) |

## S1 Tauri v2 shell + bun-compiled sidecar over stdio

Built `spikes/desktop/app` (Tauri v2, `externalBin` = `nguirim-bridge`, static HTML UI with `withGlobalTauri`,
no bundler). The sidecar `spikes/desktop/bridge/bridge.ts` is a JSON-lines entry point (`send` text/paths,
`receive` + `accept`/`decline`, `cancel`, `probe`), built on the CLI's own `startSend`/`startReceive`,
`planTar`/`createTarStream` and `extractTar`, so the protocol code is unchanged. One transfer per process.

Numbers (release build, arm64, ad-hoc signed):

| Metric | Value |
|---|---|
| `.app` size | 67.3 MiB (sidecar 64.8 MB + Tauri shell 5.8 MB) |
| DMG size | 27.8 MiB (29,143,290 B). Budget 45 MB: OK |
| Sidecar spawn (Rust `spawn()` call) | 1-4 ms |
| Sidecar spawn to first `ready` line | 83-113 ms (compiled with `--bytecode`) |
| Cold start to window ready (process start to webview JS `invoke`) | 1347, 1367, 1485, 1843, 2165, 2742 ms over 6 runs. Budget 1 s: **not met here**, but measured on a loaded machine; re-measure on a quiet one |
| Memory, window open, no sidecar (footprint, app + WebKit GPU/WebContent/Networking) | 57 MB fresh page; 103 MB after a few hundred progress lines were logged into the DOM (WebContent 18 MB -> 63 MB) |
| + idle sidecar | +8.2 MB |
| Window hidden (`hide()`) + sidecar | ~103 MB (WebContent stays, hiding saves almost nothing) |
| **Webview destroyed** (window closed, app kept alive, no sidecar) | **39.7 MB** (app 20 + GPU 14 + Networking 5.7). Budget 40 MB: borderline OK |
| Window recreate after destroy | 92 ms |

So the plan's "destroy the webview when hidden" is what delivers the tray budget; plain hide does not.
Gotcha: the WebKit helper processes are not children of the app; measure with `footprint` per pid
(`app/mem.sh`). Closing the last window quits the app unless `RunEvent::ExitRequested` is intercepted
(`api.prevent_exit()`, done in `main.rs`).

Round trips (`app/run-s1.sh`, relay on 127.0.0.1:18080, CLI = `bun packages/cli/src/main.ts`, `NGUIRIM_TRANSPORT=lan`):
- Desktop sends text, CLI receives: OK, transport `lan`.
- Desktop sends 256 MB file, CLI receives: sha256 equal (a82af6c9...), 1.74 s end to end (~147 MB/s), `via: lan`.
- CLI sends 64 MB file, desktop receives and accepts via stdio: sha256 equal, `via: lan`.
- Headless bridge-to-bridge test (`bridge/drive.test.ts`, 32 MB, text + file) also passes, uncompiled and compiled.
- Progress events stream from the sidecar to the Rust side (`CommandEvent::Stdout`) and to the webview via `emit`.

Caveat: sender and receiver are on the same host, so "LAN direct" ran over this machine's own LAN address
(`192.168.1.137`) and loopback hints. It proves the code path and the transport selection, not a real
two-host network. Windows/Linux builds, WebView2 start time: **untested on this machine**. No cross-compile
was attempted (needs MSVC/Linux linkers; not cheap).

Reproduce: `bun install` in `spikes/desktop/app`; `bun build --compile --bytecode spikes/desktop/bridge/bridge.ts
--outfile spikes/desktop/app/src-tauri/binaries/nguirim-bridge-aarch64-apple-darwin`; `PORT=18080 bun run start`;
`bun run tauri build` in `app/`; `app/run-s1.sh <path-to-.app> <workdir>`.

Gotchas: `bun build --compile --bytecode` rejects top-level `await` (wrap in `main()`); the DMG step
(`bundle_dmg.sh`) drives Finder and failed once with "Resource busy" on a rebuild (detach the leftover
`rw.*.dmg` volume); `tauri build` needs the sidecar file named with the target triple.

## S2 Notification with Accept/Decline (macOS)

Docs conflict: the plugin guide says the Actions API is mobile-only; the 2.6.0 release notes (2026-10-10) say
desktop reports actions. **Reality on macOS with plugin 2.8.1: actions work on desktop.**
`register_action_types` + `.action_type_id("offer")` + `Notification::on_action` (Rust).
- First notification triggers the macOS "Allow notifications" request; until allowed, the banner is the
  permission prompt, not our content.
- The banner shows the title/body and an actions menu ("Options" containing Decline, Accept; the plugin docs
  say two or more actions go into an Options menu). They are real accessibility actions. Driven through
  AppleScript/AX (`app/ax/`): clicking **Accept** reported `action_id: "accept"`, the app wrote `{"t":"accept"}` to the
  sidecar and the text arrived (`done`); **Decline** reported `"decline"`, the bridge sent `reject`, the CLI
  sender printed "The receiver declined the transfer."
- Clicking the notification body reports `action_id: "tap"`. The spike code treats anything but `decline` as accept,
  which is wrong: product code must map `tap` to "open the window", never to accept.
- Works from a bundled `.app` (identifier `com.nguirim.spike`); in `tauri dev` the plugin attributes the
  notification to Terminal.
- Not verified: a human mouse click on the Options menu (AX action used instead), Windows (docs: installed
  apps only, click reported only while the toast is on screen), Linux (depends on the notification daemon;
  plugin uses D-Bus). All three: **untested on this machine**; the plan's mitigation (Accept/Decline always
  in the app window) stays.

## S3 `Bun.udpSocket` discovery (macOS)

`discovery/udp.ts` (listen/send, modes `mc` 239.255.77.77, `bc` 255.255.255.255, `bcsub`, `mdns`).
- Multicast (admin-scoped group, private port 45678), limited broadcast and subnet broadcast: all delivered
  to a Bun listener on the same host over `en0` (`addMembership(group, ifaceIp)`, `setMulticastInterface`).
  Sent from the compiled sidecar launched by the app: also received (after the S5 permission).
- **Duplicates:** each multicast datagram arrived 2x (and the probe 3x with broadcast). Discovery must dedupe.
- **Port 5353 / mDNSResponder:** `Bun.udpSocket({port: 5353})` fails with `EADDRINUSE` whatever the options
  (`reusePort`, `reuseAddr`, `exclusive:false`). `node:dgram` with `reuseAddr: true` binds 5353 alongside
  mDNSResponder, joins 224.0.0.251 and sees mDNS packets from this host and from three other LAN devices
  (real cross-host multicast reception). So mDNS-compatible discovery is possible via `node:dgram`, not Bun's UDP API.
  Recommendation stands: use a private port and group, skip mDNS.
- Firewall prompt: none seen for UDP send/receive or TCP listen from these binaries (macOS application firewall
  was not blocking; not checked whether it is enabled). Multicast **send** from the app's sidecar triggers the Local
  Network prompt (S5).
- Not tested: sending to a second machine (only one available), AP-isolated networks, Windows/Linux:
  **untested on this machine**.

## S4 Tauri updater signature vs our minisign key

- `tauri signer sign` with `~/.minisign/nguirim.key` fails: "Key is not encrypted". It also rejects the raw
  key file (expects base64 of the key file). Tauri's signer (rsign2) only loads password-encrypted keys, even
  with an empty password; our key is passwordless.
- Tauri-made signature, checked by `minisign -V`: **verifies** (`tauri signer generate -p ""`, `signer sign`,
  base64-decoded `.sig` and pub file; "Signature and comment signature verified").
- Our minisign signature on a file, checked with the `minisign-verify` crate 0.3.0 (what the updater uses,
  `verify(..., allow_legacy=false)`) against `keys/nguirim.pub`: `Ok(())`. The updater formats are plain
  base64 of the `.minisig` / `.pub` text.
- Conclusion: the **verification side accepts our key**, so the apps can embed `base64(keys/nguirim.pub)` and
  one key can serve CLI and desktop. The **signing side** cannot use `tauri build`'s built-in signing with our key. Options:
  (a) sign the updater archives with our existing `minisign` release step and put `base64(.minisig)` in `latest.json`
  (no Tauri signer; our release script already does this for the CLI); (b) re-wrap the key in an encrypted container
  first (untested). Recommendation (a), unless the owner prefers a separate Tauri key.
- No secret key content was printed; the temporary base64 key copy was kept in the scratchpad only.

## S5 macOS Local Network privacy for the sidecar (ad-hoc signed)

Setup: the built `.app` (ad-hoc, bundle id `com.nguirim.spike`, sidecar identifier `a.out`) started with `open`,
sidecar spawned by Tauri, `probe` command sends UDP multicast/broadcast and a TCP connect to a LAN address.
- From Terminal (exempt): all fine, no prompt.
- From the app's sidecar: the first multicast send threw `EHOSTUNREACH` and macOS showed
  **"Allow 'nguirim-spike' to find devices on local networks?"**: attributed to the **app (the responsible
  parent), not to `a.out`/`nguirim-bridge`**. So the permission list will show the product name, which is good.
  After Allow, multicast and broadcast sends worked from the sidecar.
- A later copy of the app with a different path and re-signed executables did not prompt again, because
  macOS kept the permission (so the "asked repeatedly" warning did not reproduce for a changed cdhash on the
  same bundle id; a new bundle id was not tried).
- TCP to the router returned `ECONNREFUSED` (reachable) even before Allow, so TCP gating was not observed.
  No LAN host with an open port was available, so **TCP LAN-direct to a remote host under a denied prompt is untested**.
  Transfers to this host's own address never prompt (own address is not "local network").
- "Don't Allow" was not exercised (the permission could not be reset without admin).
- The onboarding probe idea from the plan is confirmed workable: a multicast send from the sidecar triggers
  the prompt up front.

## Updated recommendation

**Stay with Tauri v2 + sidecar.** Reasons: S1 works with the unchanged CLI code (no Rust port), the DMG is
27.8 MiB, the destroyed-webview tray state is 39.7 MB, spawn is ~100 ms; S2 shows Accept/Decline works on macOS (the
exact thing Electrobun lacks); S4 shows the existing minisign key can verify Tauri updates; S5 shows the
Local Network prompt is attributed to the app. Open items before Phase 2: cold start under 1 s needs a
re-measurement on a quiet machine (and Windows WebView2); S2/S3 on Windows/Linux; a real two-host LAN run;
`tap` must not accept; discovery needs dedupe and `node:dgram` if mDNS coexistence is ever wanted.
Switching to Electrobun is not justified by anything seen here.
For office-internal use (no signing) the macOS first-run needs "Open Anyway", unaffected by these spikes.

# nguirim desktop: implementation plan (v0.1, 2026-12-07)

Owner order 2026-12-07: build all phases (1 bridge, 2 Tauri app, 3a offline with code, 4 OS integration) from `RND/desktop.md`, with industry-standard, attractive, interactive, intuitive and informative UI/UX. Source concept: `RND/desktop.md`; spike results: `spikes/RESULTS-D.md`.

## Manager decisions (2026-12-07)

- Offline transfers ship behind Settings toggle "Offline transfers on the local network (Beta)", default **off**, until a two-laptop WAN-unplugged check passes.
- Linux ships `.deb` only (AppImage likely exceeds the 45 MB budget).
- **Desktop auto-updater is out of scope** for this round: not in the owner's feature list, adds a signing path for unsigned office builds. The tray/Settings show the version; updating = install the new build. Revisit on request.
- Desktop version = CLI version (one tag `v*`).

Constraints: no code signing (ad-hoc `signingIdentity: "-"`); only macOS runnable here (Windows/Linux get config + CI, marked untested); Rust builds and full test suites one at a time; CLI relay wire bytes unchanged (golden fixtures); no Playwright (CDP harness only); global file-size and naming rules apply.

## 1. Layout

| Path | What |
|---|---|
| `packages/desktop/` (new workspace) | `package.json`, `tsconfig.json`, `biome.json`, `build.ts`, `src/`, `test/` |
| `packages/desktop/src-tauri/` | Rust shell: `Cargo.toml`, `tauri.conf.json`, `capabilities/default.json`, `src/*.rs`, `icons/`, `binaries/` (gitignored), `windows/hooks.nsh`, `macos/SendWithNguirim.workflow/` |
| `packages/cli/src/bridge/` | `nguirim bridge` (sidecar = normal CLI binary built as `nguirim-cli-<triple>`) |
| `packages/cli/src/offline/` | Phase 3a socket mailbox, discovery, rendezvous |
| `packages/core/src/session/bridge.types.ts` | Bridge command/event types (reuses `TransferEvent`/`OfferInfo`) |

UI reuse:
- `packages/web/package.json` gets `"exports": { "./*": "./src/*" }`; desktop depends on `"@nguirim/web": "workspace:*"` and imports e.g. `@nguirim/web/app/view.ts`, `@nguirim/web/ui/button.tsx`. No extraction, no copies.
- Desktop `src/styles.css`: `@import "@nguirim/web/styles.css";` plus `@source "../../web/src";`.
- Reused unchanged: `app.shell.ts`, `view.ts`, `progress.view.ts`, `transfer.meter.ts`, `files.list.view.ts`, `files.summary.ts`, `code.hint.ts`, `qr.view.ts`, `toast.view.ts`, `messages.ts`, `screens.ui.tsx`, `ui/*`.
- `SendScreens`/`ReceiveScreens` get `{ desktop?: boolean }` (default false; web markup must stay byte-identical, check with `cmp` of built `dist/app/index.html`). Desktop variant: send-idle uses `Button action="pick-files"`/`"pick-folder"`; send-waiting wraps link+QR in `data-show="share-link"` (hidden offline) and says "Keep nguirim open"; receive-offer says "Accept" with a `data-text="dest"` line + Change action; receive-done has `action="reveal"` (OS label) and `action="open-folder"`.
- `progress.view.ts` `TRANSPORT` gains `lan: { label: "Local network", tip: "Direct on your local network; nothing goes through the relay." }`.
- Desktop-only panels (Settings, Onboarding, Recent) are `data-show` panels; `VIEW_STATES` unchanged.
- JS talks to Rust via `withGlobalTauri` (`window.__TAURI__`), no `@tauri-apps/api` dependency.

## 2. Bridge protocol (`docs/bridge-protocol.md`)

Transport/lifetime:
- Rust spawns `nguirim-cli [-s <relay>] bridge` (sidecar, spawned from Rust; webview has no shell permission).
- UTF-8 JSON, one object per line; stdin lines capped at 4 MiB (longer → fatal `BAD_COMMAND`). stdout = events only; stderr = logs without paths, names or text.
- One transfer per process; `plan` and `probe` are one-shot.
- Exit codes: 0 after `done`, 1 after fatal `error`, 2 on protocol violation. stdin EOF = `cancel`.

Versioning: first line always `{"t":"ready","v":1,"version":"<cli version>"}`; UI refuses `v !== BRIDGE_PROTOCOL_VERSION` with "Reinstall nguirim". Additive fields keep `v:1`; unknown fields ignored; unknown `t` → non-fatal `error BAD_COMMAND`.

| Command (stdin) | Meaning |
|---|---|
| `{"t":"send","paths":[abs…],"offline":bool}` | files/folders, absolute paths; `planTar` + `createTarStream`, same offer as `send.command.ts` |
| `{"t":"send","text":"…","offline":bool}` | text ≤ 1 MiB UTF-8 |
| `{"t":"receive","code":"…","dest":abs,"offline":bool}` | nothing written before `accept` |
| `{"t":"accept"}` / `{"t":"decline"}` | only after `offer`; earlier → non-fatal `BAD_COMMAND`; second answer ignored |
| `{"t":"cancel"}` | any time |
| `{"t":"plan","paths":[…]}` | one-shot sizes for the file list |
| `{"t":"probe"}` | one-shot: UDP bind on offline port, multicast query, TCP listen 1 s (triggers macOS Local Network / Windows firewall prompt) |

| Event (stdout) | Shape |
|---|---|
| `ready` | above |
| `plan` | `{items:[{path,name,kind:"file"\|"dir",bytes,fileCount}],bytes,fileCount}` |
| `code` | `{code, offline:bool}` |
| `event` | `{e: TransferEvent}` as core emits it; `progress` throttled ≤10/s plus final |
| `offer` | `{offer: OfferInfo}`, name through `stripControl` |
| `lan` | `{status:"unreachable"}` (wrap `cliTransportEnv.lan.dial` in the bridge) |
| `mode` | `{offline:true}` |
| `done` | `{via?, items?: abs paths, text?: string (≤1 MiB), declined?:true, cancelled?:true}` |
| `probe` | `{multicast:"ok"\|"blocked"\|"error", listen:"ok"\|"error", detail?}` |
| `error` | `{code, message, fatal}` (`TransferError.code` / `CliError` / `BAD_COMMAND`; message from `describeError`) |

Mapping (wire unchanged): `bridge.command.ts` dispatched from `main.ts` with the same `CommandCtx`; uses `ctx.transport.startSend/startReceive`, `planTar`/`createTarStream`, `hasFreeSpace` + `extractTar`. Receive mirrors `receive.command.ts`: free-space check then decline; extract into a temp folder so cancel leaves no partial files. Text >1 MiB saved as `text.txt` in dest with auto-rename. Rust kills the process if not exited 3 s after `cancel`.

## 3. Phase 3a: offline with code

Core seam (T2, no wire change):
- New `transport/mailbox.types.ts`: `interface Mailbox { role; nameplate; signal; post(msg, detached?); next(); close(); remove(report?) }`; `RoomClient implements Mailbox`.
- `Session.room: Mailbox`; `senderPake`/`receiverPake` accept `Mailbox`.
- `channel.service.ts` WS/HTTP branches use `relayRoom(s.room)` (`instanceof RoomClient`, else `networkError("relay transport (offline session)")`).
- `SendOptions.rendezvous?` / `ReceiveOptions.rendezvous?` with today's createRoom/joinRoom + PAKE as defaults. Export `senderPake`, `receiverPake`, `Session`, `Mailbox`.

CLI offline (T5):
- `socket.mailbox.ts`: `Mailbox` over `node:net`, newline JSON of existing `MailboxMessage`s, lines capped at `MAX_MAILBOX_MESSAGE`.
- `offline-discovery.service.ts` (`node:dgram`, `reuseAddr`): sender binds `OFFLINE_PORT` 45678, joins `OFFLINE_GROUP` 239.255.77.77 on each non-internal IPv4 interface, answers matching queries by unicast. Receiver sends `{"p":"nguirim-v1","t":"query","np":"<word1>"}` at 0/500/1000 ms to group (per interface) and 255.255.255.255; replies `{"p":"nguirim-v1","t":"here","np","port"}` collected for 1500 ms, deduped by `address:port`, packets >512 B ignored. Sender pre-checks its word1 for 300 ms and re-picks if taken.
- `offline-rendezvous.service.ts`: sender TCP listen port 0; each connection gets its own `SocketMailbox` + fresh `senderPake`; ≤8 pending; no `pake` in 5 s → dropped, not counted. `WRONG_CODE` counts toward shared `OFFLINE_MAX_FAILURES` = 3; on the 3rd close listener + discovery and throw `WRONG_CODE` ("Someone tried wrong codes — start again"). First confirmed session wins. Receiver tries candidates in turn; 3 `WRONG_CODE` → "Ask for a new code"; none → `NETWORK` "Couldn't find the sender on this network". Data uses existing `lan.service.ts`.
- Bridge wiring: sender `offline:true` tries relay, on `NETWORK` falls back to offline rendezvous and emits `code{offline:true}` + `mode`. Receiver `offline:true`: discovery first (≤1.5 s), then relay.
- With the toggle off, behaviour is exactly today's; no-internet copy: "No internet. Both devices need internet, or turn on offline transfers in Settings."
- Docs: `docs/protocol.md` §11 "Offline rendezvous (desktop, beta)"; `OFFLINE_*` constants in `packages/shared/src/protocol.constants.ts`.

## 4. Phase 4: OS integration

All entry points pre-fill only (nothing starts by itself): Rust validates each path (absolute, exists via `symlink_metadata`), emits `prefill{paths}`, shows the window on Send.
- macOS: `bundle.fileAssociations` for `public.item`/`public.folder` (rank Alternate) → Dock-icon drop and Finder "Open With > nguirim" via `RunEvent::Opened`. "Send with nguirim" Quick Action: `macos/SendWithNguirim.workflow` (shell step `open -a "<app path>" "$@"`), installed by a Settings/onboarding toggle into `~/Library/Services/` + `/System/Library/CoreServices/pbs -update`. If it does not appear, document the System Settings tick and "Open With". Launch at login: `tauri-plugin-autostart` with `--hidden` (tray only, no webview).
- Windows: NSIS `installerHooks` write per-user `HKCU\Software\Classes\*\shell\nguirim` and `…\Directory\shell\nguirim` (`MUIVerb="Send with nguirim"`, `Icon`, `command "$INSTDIR\nguirim-desktop.exe" --send -- "%1"`, `MultiSelectModel=Player`); removed on uninstall. `tauri-plugin-single-instance` forwards argv. Win11 top-level menu needs a signed sparse package → verb sits under "Show more options" (documented).
- Linux: `.deb` fileAssociations → "Open With" only.
- Tray drop: Tauri has no tray drop event; Dock drop covers macOS; documented limit elsewhere.
- Argv parser (`--send -- <paths…>`, `--hidden`) is a pure Rust function with unit tests.

## 5. Build, size, CI, budgets

- Sidecar: `externalBin: ["binaries/nguirim-cli"]` → `binaries/nguirim-cli-<rust triple>[.exe]`. `mainBinaryName: "nguirim-desktop"`, `productName: "nguirim"`, `identifier: "com.nguirim.desktop"`, `version: "../package.json"`.
- `scripts/desktop.targets.ts`: `darwin-arm64→aarch64-apple-darwin`, `darwin-x64→x86_64-apple-darwin`, `windows-x64→x86_64-pc-windows-msvc`, `linux-x64→x86_64-unknown-linux-gnu`; bundles `app,dmg` / `nsis` / `deb`; Bun target from `CLI_TARGETS`.
- `scripts/build-desktop.ts --target <os-arch>` (default current): compile CLI sidecar (`--compile --minify --bytecode`), build desktop UI, `bun x tauri build --target <triple> --bundles <…>`, print sizes, fail if installer >45 MB or `.app` >100 MB.
- Root scripts: `build:desktop`, `build:desktop:{darwin-arm64,darwin-x64,windows-x64,linux-x64}`; typecheck chain adds `bun run --cwd packages/desktop typecheck`.
- Cargo release profile from spike (`opt-level="s"`, lto, strip, `panic=abort`). WebView2 `downloadBootstrapper`.
- Plugins (crates.io 2026-12-07): tauri 2.13 (tray-icon), tauri-build 2.8, shell 2.6, notification 2.8, dialog 2.9, opener 2.7, single-instance 2.5, autostart 2.7. JS devDep `@tauri-apps/cli` 2.13.0. No store plugin (localStorage), no updater (see decisions).
- `.github/workflows/desktop.yml` (untested): tag `v*` + `workflow_dispatch`; matrix macOS arm64/x64, windows-latest, ubuntu-22.04; setup-bun, rust-toolchain, rust-cache; Linux apt `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils`; `bun run build:desktop -- --target $T`; `--self-test` on native targets; upload artifacts.
- Budgets (`packages/desktop/scripts/budget.sh`): installer size from build; idle tray RAM (`--hidden`, 10 s, `footprint`) ≤40 MB; window open ≤150 MB incl. WebKit pids; cold start `NGUIRIM_DESKTOP_TIMING=1` → `window_ready_ms` on `ui_ready`, median of 5 ≤1000 ms (window `visible:false` until `ui_ready`); zero idle network (`lsof`); LAN throughput within 10 % of CLI.

## 6. Tasks

Rust tasks (⚙) one per wave. Merge order: T0; T2 → T1 → T4 → T3; T5 → T8 → T6; T7 → T9.

Wave 0
- **T0 contract**: `packages/core/src/session/bridge.types.ts`, one export line in `packages/core/src/index.ts`, `docs/bridge-protocol.md` skeleton. Verify `bun run typecheck`.

Wave 1
- **T1 bridge**: `packages/cli/src/bridge/{bridge.command,bridge.protocol,bridge-send.service,bridge-receive.service,bridge-probe.service}.ts`, `packages/cli/src/{cli.args.ts,main.ts,io/help.view.ts}`, `packages/cli/test/bridge/**`, `packages/cli/test/cli/args-config.test.ts`, `docs/bridge-protocol.md`. Unit tests (fake transport/runtime) + e2e with `startRelay` (bridge↔bridge, bridge↔CLI both ways, 32 MiB sha256, `NGUIRIM_TRANSPORT=lan|ws|http`, cancel leaves no files, compiled binary once; opt-in `NGUIRIM_BIG=1` 1.9 GiB). Verify `bun test packages/cli/test/bridge`.
- **T2 core seam**: `packages/core/src/transport/{mailbox.types.ts,handshake.service.ts,channel.service.ts,mailbox.client.ts}`, `packages/core/src/session/{send,receive}.service.ts`, `packages/core/src/index.ts`, `packages/core/test/**`, `packages/cli/test/transport/**` (type fixes only). Verify `bun test packages/core && bun test packages/cli/test/transport`; golden fixtures untouched.
- **T3 ⚙ shell + build**: `packages/desktop/src-tauri/**`, `scripts/{build-desktop.ts,desktop.targets.ts,desktop.targets.test.ts}`, root `package.json`, root `biome.json` (exclude `src-tauri/target`, `src-tauri/gen`), `.gitignore`, `.github/workflows/desktop.yml`. Rust: `main.rs`, `bridge.rs` (spawn/forward `bridge{id,line}`, `bridge-exit`, write, kill after 3 s), `window.rs` (hidden until `ui_ready`), `tray.rs` (Send files…, Receive with code…, Open, Quit), `--self-test`. Verify `cargo test`, `bun run build:desktop`, `--self-test`.
- **T4 desktop UI**: `packages/desktop/{package.json,tsconfig.json,biome.json,build.ts,src/**,test/**}`, `bun.lock`, `packages/web/{package.json,src/app/SendScreens.tsx,src/app/ReceiveScreens.tsx,src/app/progress.view.ts}` + matching web tests. Pure tests with fake IPC; recent store never stores codes; build test (single script, web Tailwind class present, JS ≤80 KB gzip); web `dist/app/index.html` byte-identical.

Wave 2
- **T5 offline 3a**: `packages/cli/src/offline/**`, `packages/cli/src/bridge/{bridge-send,bridge-receive}.service.ts`, `packages/shared/src/protocol.constants.ts`, `packages/cli/test/offline/**`, `docs/protocol.md` §11, `docs/bridge-protocol.md` offline section. Tests: discovery dedupe/512 B cap/foreign `p`; offline bridge↔bridge relay down 32 MiB sha256 via `lan`; attacker connects first → honest succeeds; 3 wrong → listener closed; spoofed `here` skipped; receiver 3 failures message; toggle off unchanged.
- **T8 UI integration + e2e**: `packages/desktop/src/**`, `packages/desktop/test/**`. Real IPC names (§7); onboarding runs `probe`; offline toggle + copy; LAN badge + unreachable tip; localStorage persistence check. CDP e2e with fake `__TAURI__` proxying to real `bridge` processes: UI→CLI and CLI→UI sha256, decline, cancel, wrong code did-you-mean, shortcuts; skipped without Chrome.
- **T6 ⚙ desktop features**: `packages/desktop/src-tauri/**`. `notify.rs` (offer notification when window unfocused, Accept/Decline actions → stdin; **tap only focuses, never accepts**; done notification click → reveal), `files.rs` (`reveal`, `open_folder` with guards), close-during-transfer hides window, autostart `--hidden`, capabilities minimal, CSP `default-src 'self'; img-src 'self' data:`.

Wave 3
- **T7 ⚙ OS integration**: `packages/desktop/src-tauri/**` (incl. `windows/hooks.nsh`, `macos/SendWithNguirim.workflow/`, fileAssociations/nsis), `packages/desktop/src/{SettingsPanel.tsx,OnboardingPanel.tsx,settings.store.ts}` toggles. `launch.rs` argv parser + single-instance + `RunEvent::Opened` → `prefill`; `integration.rs` Quick Action install/remove.
- **T9 docs + QA + budgets**: README desktop section (short, no rewrite), CHANGELOG `[Unreleased]`, `docs/desktop.md` (unsigned install / Open Anyway / SmartScreen / Local Network / Services tick / limits), `packages/desktop/scripts/budget.sh`, screenshots `ASSETS_README/desktop-*.png`, real `.app`↔CLI transfers, `PLAN/desktop-report.md`.

## 7. Interfaces

- Rust commands: `transfer_start(id, server, command_line)`, `transfer_write(id, line)`, `ui_ready()`, `reveal(path)`, `open_folder(path)`, `set_launch_at_login(on)`, `set_finder_action(on)` (macOS), `pick_files()/pick_folder()/pick_dest()` via dialog plugin.
- Rust events: `bridge {id,line}`, `bridge-exit {id,code}`, `notification-action {id,action}`, `prefill {paths}`, `navigate {to}`.
- localStorage `nguirim.settings`: `{downloadDir, relayUrl, offline:false, launchAtLogin:false, finderAction, onboarded}`; `nguirim.recent`: `[{dir, name, bytes, fileCount, via, at, items?}]` (≤20, **no codes**).
- Shortcuts: ⌘/Ctrl O files, ⇧⌘O folder, ⌘1/⌘2 tabs, ⌘, Settings, ⌘C on code screen (no selection) copies code, Enter receive, Esc cancel/decline before data flows, ⌘W hide window.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Core seam regresses relay | golden + all CLI/web tests; `instanceof` guard |
| localStorage not persisted | T8 checks across relaunch; fallback Rust `settings.json` |
| Cold start >1 s | window shown on `ui_ready`; measure on a quiet machine, report honestly |
| Notification actions on Win/Linux unverified | Accept/Decline always in the window |
| Quick Action needs user enabling | "Open With" fallback + documented tick |
| Windows/Linux untested | CI `--self-test`; documented |
| No quarantine on received files | reveal only, no "Open file" |
| Offline word1 collisions | pre-pick query; documented |
| Bun `node:dgram` multicast options | loopback tests; two-laptop check by owner |

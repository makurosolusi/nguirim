# Desktop app — delivery and sleep report (2026-12-07)

Result: the nguirim desktop app (Tauri v2 shell + bundled `nguirim bridge` sidecar) is on local `main`
(head after this report). Phases 1, 2, 3a and 4 of `RND/desktop.md` are done for macOS. Nothing pushed.

## Evidence
- Suites: cli, core, shared, server, web, scripts and desktop all green; desktop 49 pass, 0 fail, twice in a row.
  `bun run typecheck`, `bun run lint` green.
- `bun run build:desktop:darwin-arm64` → `packages/desktop/src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/nguirim_0.1.0_aarch64.dmg`
  (29.4 MB; budget ≤ 45 MB) and `nguirim.app` (70.1 MB). Launched with `open -n`: one window shown; quit leaves no process.
- Transfers desktop↔CLI (text, file, folder) covered by the bridge relay e2e, the compiled-binary tests and the
  desktop UI e2e against real bridge processes.

## Decisions
1. Offline transfers ship as Beta, off by default (setting). A code expires after 3 wrong attempts (critic rule).
2. Builds are ad-hoc signed, no notarisation, no auto-updater (owner: office use only).
3. Fixed during wrap-up: the window never appeared on macOS (`ui_ready` waited for `requestAnimationFrame`,
   which WebKit never runs for a hidden window) — now a `setTimeout`; a desktop e2e race (connected view can be skipped).
4. The nested delivery manager was stopped: its workers stalled on permission prompts in sleep mode and QA looped.
   The top manager now runs workers directly (brain "donts").

## Not done and why
- Windows (`.msi`/NSIS) and Linux (`.deb`) builds are configured but not built or run: only macOS is available here.
- Real two-machine LAN transfer and the macOS Local Network "Don't Allow" path: one machine only.
- Idle RAM and cold start were not re-measured after the fixes; use `packages/desktop/scripts/budget.sh <nguirim.app> <dmg>`
  on a quiet machine (spike numbers: ~40 MB tray idle; window ready 1.35–2.7 s under load vs 1 s target).
- QA was cut short by the owner's call; any non-blocking QA findings were not collected.

## Queued for the owner
- Push: `git push origin main`.
- Try the app: open the DMG above, drag nguirim to Applications, built on this Mac it opens directly; on other Macs allow it once in System Settings → Privacy & Security → Open Anyway (unsigned).
- Office test on Windows/Linux and two machines on the same network (see `docs/desktop.md`).

SLEEP-REPORT: DONE

# Desktop OS integration

Every entry point below only **pre-fills the Send list**. Nothing starts a transfer until the user presses Send.
Rust (`launch.rs`) keeps only absolute paths that exist (`symlink_metadata`, so symlinks count), shows the
window and emits `prefill {paths}`. Paths are never logged.

| OS      | What you get                                                                 | How                                                                                                                                                                              |
| ------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | Dock-icon drop, Finder Open With > nguirim, Quick Action "Send with nguirim" | `bundle.fileAssociations` (`public.item`, `public.folder`, rank Alternate) → `RunEvent::Opened`; Quick Action installed by the Settings toggle                                   |
| Windows | Explorer verb "Send with nguirim" on files and folders, Open With            | NSIS hook `src-tauri/windows/hooks.nsh` writes per-user `HKCU\Software\Classes\{*,Directory}\shell\nguirim`; second launches forward argv through `tauri-plugin-single-instance` |
| Linux   | Open With only (`.deb`)                                                      | `fileAssociations`; single-instance forwarding as on Windows                                                                                                                     |

Command line: `nguirim-desktop --send -- <absolute paths…>` (everything after `--` is a path, even if it starts
with `-`) and `--hidden` (login item: tray only).

## macOS Quick Action

Settings → "Send with nguirim in Finder" copies `SendWithNguirim.workflow` (embedded in the binary from
`src-tauri/macos/`) to `~/Library/Services/Send with nguirim.workflow`, with the app path templated into the
shell step `open -a "<app>" "$@"`, then runs `/System/Library/CoreServices/pbs -update`. Off removes it. On every
launch the path is rewritten if the app moved. Needs the installed `.app` (not a dev build).

Checked on macOS 15 (Darwin 24.5), with the workflow installed by hand the same way:

- `pbs -dump_pboard` lists "Send with nguirim" (`public.item`, Finder context) after `pbs -update`.
- Running it with `automator -i <file> <workflow>` launched the target app through the shell step.
- Not verified: the Finder right-click menu itself (no GUI check). No `NSServicesStatus` entry is needed on this
  machine; if macOS hides it, the user ticks it under System Settings → Keyboard → Keyboard Shortcuts → Services →
  Files and Folders. The Settings text says so, and Open With is the fallback.

## Limits

- Windows 11 puts classic verbs under "Show more options"; a top-level entry needs a signed sparse package.
- Windows and Linux paths are **untested** on real machines (written to the documented NSIS and registry shapes;
  CI only runs `--self-test`). `MultiSelectModel=Player` starts one process per selected item; single-instance
  merges them into one Send list.
- Tauri has no tray drop event: only the macOS Dock drop exists.
- The Quick Action toggle is macOS only; `set_finder_action` returns an error elsewhere (the Windows verb is installer-managed).
- The updater is out of scope.

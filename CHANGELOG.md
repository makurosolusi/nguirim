# Changelog

All notable changes to nguirim are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-07

### Added

- Desktop app for macOS (Windows and Linux builds configured, untested): the same send and receive flow as the web app, plus drag and drop onto the window or Dock icon, a menu-bar/tray icon that keeps receiving with the window closed, Accept/Decline notifications for incoming transfers, a choice of download folder, Show in Finder when done, a recent-transfers list that never stores codes, a badge showing the real transport ("Local network" or relay), first-run setup that explains the Local Network permission, and keyboard shortcuts. Build it with `bun run build:desktop`.
- "Send with nguirim" from Finder (Open With and a Quick Action) and, on Windows, from the Explorer context menu (per-user, untested).
- Offline transfers on the local network (Beta, off by default): send with a code when there is no internet. A code expires after 3 wrong attempts.
- `nguirim bridge`: a JSON-lines interface on stdin/stdout that the desktop app uses to drive transfers (see `docs/bridge-protocol.md`).

### Fixed

- When the receiver fails after accepting, the sender now reports the receiver's error instead of claiming the data was tampered with.

## [0.1.0] - 2026-12-06

First release.

### Added

- `nguirim send` for files, folders (several at once), text (`-t`), the clipboard (`-c`) and piped stdin.
- `nguirim <code>` to receive: files land in the current folder (or `-o <dir>`); text goes to stdout or the clipboard (`-c`).
- Web app at `/app/`: send and receive in the browser with no install or account, interoperable with the CLI in both directions. Guided steps, file list, code with copy, link, QR and Share, live speed and time left.
- Three-word codes made of common Indonesian animal names (`sapi-kuda-kerbau`) that forgive case, separators and a single typo per word.
- End-to-end encryption: CPace PAKE (draft-irtf-cfrg-cpace-21, ristretto255) and AES-256-GCM streaming. The relay only sees ciphertext; one wrong guess cancels the transfer.
- Fastest path first: direct LAN connection, then a WebSocket relay with resume, then a chunked HTTP relay.
- Zero friction: no confirm prompt by default (`--ask` to opt in), existing names are auto-renamed (`report (1).pdf`; `--force` overwrites), no config needed.
- `nguirim config -s <url>` saves your relay; `nguirim config` shows it, `--reset` restores the default `https://nguirim.malikkurosaki.com`.
- `nguirim update`: signed self-update from GitHub Releases (minisign), refuses downgrades.
- Self-hostable relay server as a single binary with the landing page and web app built in; every setting optional. Runs on Linux, macOS and Android/Termux.
- Live relay stats on the landing page (totals only: no IP addresses, codes or file names are stored).
- Native binaries for macOS, Linux, Android/Termux and Windows (x64 and arm64), plus a one-line `install.sh` that verifies checksums and, when minisign is installed, the signature.

### Security

- The relay rejects cross-site requests by `Origin`, sends `Referrer-Policy` and `X-Content-Type-Options` everywhere, and a strict Content-Security-Policy on `/app/`.

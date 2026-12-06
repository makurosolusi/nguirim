# Changelog

All notable changes to nguirim are listed here. Versions follow [Semantic Versioning](https://semver.org/).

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

# Changelog

All notable changes to nguirim are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-06

First release.

### Added

- `nguirim send` for files, folders (several at once), text (`-t`), the clipboard (`-c`) and piped stdin.
- `nguirim <code>` to receive: files land in the current folder (or `-o <dir>`); text goes to stdout or the clipboard (`-c`).
- Three-word codes (`sapi-jambu-kuda`) that forgive case, separators and a single typo per word.
- End-to-end encryption: CPace PAKE (draft-irtf-cfrg-cpace-21, ristretto255) and AES-256-GCM streaming. The relay only sees ciphertext; one wrong guess cancels the transfer.
- Fastest path first: direct LAN connection, then a WebSocket relay with resume, then a chunked HTTP relay.
- Zero friction: no confirm prompt by default (`--ask` to opt in), existing names are auto-renamed (`report (1).pdf`; `--force` overwrites), no config needed.
- `nguirim update`: signed self-update from GitHub Releases (minisign), refuses downgrades.
- Self-hostable relay server as a single binary with the landing page built in; every setting optional.
- Native binaries for macOS, Linux, Android/Termux and Windows (x64 and arm64), plus a one-line `install.sh` that verifies checksums and, when minisign is installed, the signature.

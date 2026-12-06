# Changelog

All notable changes to nguirim are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Web client at `/app/`: send and receive in the browser with no install. Works with the CLI in both directions.
- Live relay stats on the landing page.
- Browsers authenticate the relay WebSocket through the `Sec-WebSocket-Protocol` header. CLIs keep using the `Authorization` header.

### Changed

- Codes now use only common Indonesian animal names (`sapi-kuda-kerbau`); fruits and English words are gone. The list shrank to 183 words, so a relay holds at most 183 open rooms. Update every CLI and the relay together: a code is checked against the local list, so an older build rejects a code with one of the 21 new words (or autocorrects it to a nearby old word, which then counts as a wrong guess), and a new build rejects fruit codes and nameplates from an older relay or sender.
- The relay sends `Referrer-Policy` and `X-Content-Type-Options` on every page, and a strict Content-Security-Policy on `/app/`.
- Landing page and web app redesigned in the standard shadcn/ui neutral style. The web app now guides each step: file list with sizes, a five-step timeline, the code with copy, link, QR and Share, live speed and time left, a summary when done, and "did you mean" hints when typing a code.
- After a broken direct connection, the sender waits up to 2 s for the receiver's failure reason, so it shows the real cause.

### Fixed

- The live stats no longer say "1 transfers in progress".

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

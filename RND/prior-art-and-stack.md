# R&D: prior art and stack facts

Date verified: 2026-12-06 (analyst, primary sources). Confidence noted where not high.

## Prior art

| Tool | Code | Crypto | Transport | LAN | Extras |
|---|---|---|---|---|---|
| croc v11.6.9 (MIT) | 3 words from 7,223-word list | "PAKE" (scheme not on README) | P2P with self-hostable relay (TCP 9009-9013) | not documented (`--ip` flag) | multi-file/folder, resume, `--text`, `croc update` |
| magic-wormhole | `7-crossover-clockwork` (server-assigned nameplate + 2 words) | SPAKE2; single-use code → malicious server gets one guess | WebSocket mailbox (control + PAKE) + TCP transit relay only if direct fails | IP hints sent inside the encrypted channel, direct tried first | dirs, text |
| wormhole-william (MIT) | Go port, wire-compatible | same | same | same | dirs, text |

**Copy from magic-wormhole:** server-assigned nameplate + words, PAKE, WS mailbox, encrypted IP hints for LAN.

## Stack

| Fact | Value | Confidence |
|---|---|---|
| Bun latest | v1.4.5 (2026-11-19) | high |
| Tar | `Bun.Archive` (since 1.3.6): create tar/tar.gz, `extract(dir)`; traversal-safe (abs paths relativised, `..` blocked, outside symlinks skipped) | high |
| Tar streaming | No streaming API documented; file-based (temp file) → spike needed | high |
| Compile targets | linux x64/arm64 (+musl), windows x64/arm64, darwin x64/arm64 | high |
| Binary size | ~33 MB (14 MB gz with `--trim`) official; third parties 50-96 MB | medium |
| `util.parseArgs` | `node:util` fully implemented (parseArgs not named) | medium |
| Clipboard text | No native API → shell out (`pbcopy`, PowerShell, `wl-copy`/`xclip`) | medium |
| Elysia latest | 1.4.32 (2026-11-11); `.ws()` defaults: 16 MB payload, 120 s idle, backpressure 16 MB | high |
| `Bun.serve` idle | closes idle connections after 10 s; use `server.timeout(req, 0)` for long streams | high |
| Request-body streaming / `maxRequestBodySize` default | not documented → spike | not found |
| Web Crypto | ChaCha20-Poly1305 supported; HKDF/AES-GCM/X25519 not listed missing | medium |

## PAKE options

| Library | Status |
|---|---|
| `@cipherman/pake-js` | SPAKE2+/CPace, v0.1.1, unaudited (README says audit before prod) |
| `@cloudflare/opaque-ts` | OPAQUE, BSD-3, no releases, no audit statement |
| `spake2-wasm` | Rust→WASM, low info |
| `@noble/curves` | MIT, audited (Trail of Bits Aug 2026); primitives only, no PAKE |

No pure-JS magic-wormhole-compatible SPAKE2 found. Do not invent a PAKE.

## Installer / self-update

- `bun.sh/install` verifies nothing — don't copy that.
- Pattern: `SHA256SUMS` signed with minisign (pinned public key), verify before install, fail closed,
  atomic replace with rollback.

## Spikes needed

1. `Bun.Archive` streaming vs temp file; fallback `modern-tar` or small tar writer.
2. Elysia/Bun request-body streaming and `maxRequestBodySize` default; through Cloudflare Tunnel.
3. Real binary sizes for all targets with `--minify --trim`.

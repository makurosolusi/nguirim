# nguirim — concept (v0.2)

Date: 2026-12-06 · Status: scope agreed with owner; next step is the implementation plan.
Project language: English for everything we ship (code, UI, CLI output, docs, commits).
Related: `RND/cloudflare-limits.md`, `RND/prior-art-and-stack.md`, `RND/critique.md`.

## One-line pitch

Send files, folders or text from one computer to another with a short code:
`nguirim send report.pdf` → `sapi-jambu-kuda` → on the other machine `nguirim sapi-jambu-kuda`.

## Owner decisions (2026-12-06)

- PAKE is in v1.
- LAN direct, WebSocket and self-update are **also in v1** (not deferred), built with the critic's fixes below.
- Server and CLI both ship as single-file binaries.

## Components (one repo, Bun workspaces)

| Part | Stack | Role |
|---|---|---|
| `server` | ElysiaJS (Bun) | PAKE mailbox + relay; serves the embedded landing page |
| `web` | Vite + React + shadcn | Landing page; tree-shaken lucide icons, inline SVG, AVIF/WebP images |
| `cli` | Bun | The `nguirim` command |

- Both `server` and `cli` build with `bun build --compile`; the landing page build is embedded in the
  server binary (`with { type: "file" }` / `Bun.embeddedFiles`), so a deploy is one file.
  Scripts: `bun run build:binary` (current platform), `bun run build:binary:all`
  (macOS x64/arm64, Linux x64/arm64; Windows x64/arm64).
- Android/Termux: **supported natively.** Verified 2026-12-06: Bun GitHub releases ship
  `bun-linux-aarch64-android` and `bun-linux-x64-android(-baseline)` (v1.4.4+), and locally
  `bun build --compile --target=bun-linux-aarch64-android` (Bun 1.4.2) produced an ARM64 ELF with
  interpreter `/system/bin/linker64` (bionic) — no glibc-runner/grun needed. Test binary size: 84 MB
  (unminified hello world). The `CompileTarget` reference page is outdated. Owner confirms these binaries run on Termux
  in another project — no device spike needed.
  `build:binary:all` targets: darwin x64/arm64, linux x64/arm64, linux-aarch64-android, linux-x64-android,
  windows x64/arm64.
- Releases: binaries + `SHA256SUMS` signed with minisign on GitHub Releases. `install.sh` is served
  from GitHub (not the self-hosted server), wrapped in `main(){...}; main`, verifies checksum and
  signature, installs to `~/.local/bin` without sudo. The server is behind Cloudflare Tunnel.

## CLI surface

```
nguirim send <file|folder>...        # one or more files/folders (folders → tar stream)
nguirim send -t "text"               # short or long text
nguirim send -c                      # send clipboard contents
cat log.txt | nguirim send           # stdin (only when no file args are given)
nguirim send < data.json

nguirim <code>                       # receive: files into a new subfolder, text printed
nguirim <code> -c                    # receive text into clipboard
nguirim <code> > out.txt             # receive to stdout when piped

nguirim update                       # self-update (GitHub only, signature verified)
-h/--help  -v/--version  -s/--server <url>  -q/--quiet  --force  -y (skip confirm)
```

- Args via built-in `util.parseArgs`. Server: `-s` → `NGUIRIM_SERVER` env → config file → `https://nguirim.com`.
- Explicit args always win over stdin. No args + TTY stdin → error, don't hang.
- Confirm prompt reads from `/dev/tty` (`CONIN$` on Windows); no TTY → require `-y`.
- Code and text may also come from stdin/prompt (avoid leaking into `ps`/shell history).
- Strip C0/C1 control characters from received text/filenames when stdout is a TTY.
- `NO_COLOR` respected; exit 0 on success, non-zero on failure; binary stdout on Windows.

## Code

- Three words, Indonesian animals + fruits, lowercase, hyphen-separated (`sapi-kadal-kuda`).
- ~300 single-token words; no duplicates, no subcommand names, no pairs within edit distance 1;
  input case-insensitive. Generated with `crypto.getRandomValues` + rejection sampling.
- **Word 1 = nameplate** (plaintext room on the server). **Words 2-3 = PAKE password.**
- One-time use; pairing expires in ~10 min; server rate-limits by `CF-Connecting-IP` (IPv6 by /64).

## Crypto

- PAKE: CPace over ristretto255 built on `@noble/curves` (audited primitives), validated against the
  IETF draft test vectors. No unaudited PAKE library, no home-made protocol beyond the draft.
- A wrong PAKE guess aborts the session and alerts the sender → one online guess per transfer.
- Payload: STREAM-style AEAD; chunk index + last-chunk flag in AAD; total size in the authenticated
  header; per-direction HKDF keys with random salt. Truncation/reordering → receiver fails non-zero.

## Transport (all in v1)

1. **LAN direct first:** after PAKE, peers exchange local IP hints inside the encrypted channel and race
   direct connections against the relay with a 1-2 s timeout. Accept a direct peer only after it proves
   the PAKE key. No "same public IP" check (wrong under CGNAT/offices/IPv4-IPv6 split).
2. **WebSocket relay** when direct fails and WS works through Cloudflare; frames ≤1 MB; reconnect + resume.
3. **Chunked HTTP relay** fallback: ~4 MB chunks, idempotent, resumable within the process.
- Relay holds at most ~4 chunks per room in memory; full → 429/202 + Retry-After (never hold a request
  near Cloudflare's 125 s timeout). Pairing expiry does not limit transfer time.
- Size cap ≤2 GB per transfer, enforced at the relay (Cloudflare terms, personal use).

## Files & folders

- Multiple files/folders as a tar stream (`Bun.Archive` if it can stream; spike, fallback `modern-tar`).
- Extraction: only regular files/dirs; reject symlinks, hardlinks, devices; force 0644/0755; reject
  Windows drive paths, reserved names, `:` streams, case/Unicode collisions; create with O_EXCL;
  extract into a new subfolder; abort if bytes exceed the confirmed size.
- Receiver confirms ("Receive 3 files (1.2 GB)? [Y/n]"); never overwrites without `--force`; progress bar.
- Clipboard via OS tools (`pbcopy/pbpaste`, PowerShell `Get-/Set-Clipboard`, `wl-copy`/`xclip`).

## Self-update

- Fetches only from GitHub Releases (ignores `-s` / `NGUIRIM_SERVER`); verifies minisign signature;
  refuses downgrades; atomic replace (rename running exe first on Windows).

## Spikes before/early in implementation

1. `Bun.Archive` streaming vs temp file.
2. Elysia/Bun request-body streaming, `maxRequestBodySize`, WS through Cloudflare Tunnel.
3. Binary sizes for all targets with `--minify --trim`.

## Out of scope for v1

Accounts/login, transfer history, QR codes, web-based receiving, multi-user sharing.

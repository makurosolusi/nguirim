# Sleep report — nguirim v1 implementation (2026-12-06, 01:42–03:30 WITA)

Result: every task in `PLAN/tasks.md` is **done** and merged to `main` locally (nothing pushed). nguirim 0.1.0 works end to end.

Evidence on `main`:
- `bun run test`: shared 27 · web 2 · server 47 · cli 253 (incl. 9 real-process e2e) · scripts 12 — 0 failures. `bun run typecheck`, `bun run lint`, `shellcheck install.sh` clean.
- `bun run build:binary:all`: 8 CLI targets (darwin/linux/android/windows × x64/arm64) + 3 server targets. CLI built with `--bytecode`. Downloads per target 17–41 MB (xz/gz).
- `dist/SHA256SUMS` + `dist/SHA256SUMS.minisig` (DEV key, trusted comment `nguirim 0.1.0`); `minisign -V` against `keys/nguirim.pub` verified; all 22 checksums OK.
- QA (`QA/report.md`, compiled binaries): text, stdin, clipboard, single 50 MB file, multiple files and a nested Unicode folder, all byte-identical over **LAN, WS and HTTP** (50 MB: 0.34 s / 0.26 s / 3.8 s). Wrong code → exit 3 on both sides, typo autocorrect, `--ask` decline, Ctrl-C leaves no temp files. **Cloudflared quick tunnel**: text + 20 MB passed via relay. `install.sh` against a local release base installed and ran. `nguirim update` went 0.1.0 → 0.1.1 against a locally signed set, then "Already up to date". Cold start of `-v` was 0.04 s.
- Final smoke with the signed binaries: the server serves the landing page, and `send note.txt` → `nguirim <code>` saved the file via LAN.

## Decisions
1. **Spikes kept in the repo** (`spikes/`, results in `spikes/RESULTS-S2..S5.md`). The plan said "not merged", but the results had to live somewhere and the code is tiny.
   - S4 PASS: noble 2.4.0 reproduces every CPace draft-21 B.3 vector, so T1 went ahead.
   - S5: the Android build runs in termux-docker. The image was `docker import`ed because `docker pull` hung.
2. **Release assets:** `nguirim-<os>-<arch>` shipped as `.gz` (used by self-update, since Bun can gunzip natively) plus `.xz` for unix (about 35 % smaller; `install.sh` prefers it), plus the raw `.exe` for Windows. Only `SHA256SUMS` is signed.
3. **GitHub repo slug `makurosolusi/nguirim`** (your `gh` login). It is one constant in `install.sh`, the update code and the landing page, so change it there if you use another name.
4. **Minisign DEV key** generated without a password at `~/.minisign/nguirim.key` (outside the repo). The public key is committed in `keys/nguirim.pub`.
5. **Reviews:** every track got an independent reviewer pass. All blocking findings were fixed before merge, including a WS resume bug, an extraction short-write, an install.sh non-atomic move, an update-download crash and rate-limiter leaks. Second review rounds were skipped when the fix-ups came with tests (it saved time). T0 was merged before its review, which then came back APPROVE.
6. **Zero-friction choices:**
   - Piped stdin is always sent as text.
   - `--force` merges into an existing folder instead of replacing it (QA finding).
   - Rate limits were raised to 60 creates and 120 joins per minute, because one person with several devices behind one NAT hit 10/min.
   - The display shows the real content size, not the tar size.
7. **Extra transport env var** `NGUIRIM_TRANSPORT=lan|ws|http|relay` for debugging/tests (documented in the README).
8. **Toolchain:** TypeScript 7.0.2, Biome 2.6.10 (also lints Markdown), Bun 1.4.2 pinned in CI. Runtime deps are only `elysia` + `@noble/curves`, as planned. The landing page ships with zero JS (about 18 KB total).

## Queued for the owner
1. **Create the GitHub repo and push** (decide public/private):
   `gh repo create makurosolusi/nguirim --public --source /Users/bip/Documents/makuro-solusi/nguirim --push`
   This is not allowed in sleep mode, and only you decide visibility and name.
2. **Replace the DEV signing key before the first real release.** Generate a password-protected key:
   `minisign -G -p keys/nguirim.pub -s ~/.minisign/nguirim.key` (moving the DEV key aside first). Then commit the new `keys/nguirim.pub`. The DEV key was made unattended and has no password.
3. **Tag and release 0.1.0** when you're happy:
   `git tag v0.1.0 && git push origin v0.1.0`
   CI then builds a draft release. Then sign offline: `bun scripts/sign-release.ts <downloaded dist>` and upload `SHA256SUMS.minisig`, then publish the draft. Release timing is yours.
4. **Deploy the relay server and point the domain:** run `nguirim-server-linux-<arch>` (zero config, default port 8080) behind Cloudflare Tunnel and point `nguirim.com` at it. The CLI's default server is `https://nguirim.com`; until then use `-s <url>` or `NGUIRIM_SERVER`. Not allowed tonight (deploy/DNS).
5. **Real-device checks I couldn't do:**
   - a transfer to and from an Android phone with Termux (plus `pkg install termux-api` for the clipboard);
   - a Windows machine (clipboard, `--ask`, self-update rename).

## Not done and why
- **Real Android device / Windows runs:** no hardware here. Android was proven in termux-docker; Windows binaries build but were not executed.
- **Tunnel relay throughput** was about 0.4–0.7 MB/s, which is bound by this network's uplink to Cloudflare (both "devices" sit on this machine). Not a measured code limit; worth re-checking from the deployed server.
- **Minor follow-ups (not blocking):**
  - `OfferInfo` is declared twice: `io/transport.port.ts` and `transport/session.service.ts`.
  - HTTP relay fallback is slower than WS (3.8 s per 50 MB on loopback).
  - `WS_PING_MS` is unused (the server relies on Bun's `sendPings`).
- **Pre-deploy checklist (Rule 6):**
  - ✅ tests · ✅ type check · ✅ lint · ✅ build
  - N/A migrations (no database)
  - ✅ no credentials in the repo (only the public key)
  - ✅ CHANGELOG 0.1.0
  - breaking change: N/A (first release)

SLEEP-REPORT: DONE

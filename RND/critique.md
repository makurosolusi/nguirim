# R&D: critique of concept v0.1

Date: 2026-12-06 · Verdict: **sound with fixes**. Source: critic review of `RND/concept.md`.

## Findings (highest risk first)

| # | Issue | Fix |
|---|---|---|
| 1 | `room id = hash(code)` leaks the code: Cloudflare terminates TLS and sees the room id; 300³ ≈ 27M codes (~24.7 bits) brute-force in under a second → E2E broken | PAKE in v1. Word 1 = plaintext nameplate (room), words 2-3 go into the PAKE. Wrong guess aborts and alerts the sender: one online guess per transfer, no offline attack |
| 2 | Per-chunk hashes don't stop the relay truncating/reordering chunks | STREAM-style AEAD: chunk index + last-chunk flag in AAD, total size in authenticated header; per-direction HKDF keys with random salt. Test: drop final chunk → receiver exits non-zero |
| 3 | Tar extraction (croc CVE-2023-43616, -43619) | Only regular files/dirs; reject symlinks, hardlinks, devices; force 0644/0755; Windows reserved names, drive paths, `:` streams, case/Unicode collisions; create with O_EXCL; extract into a new subfolder; stop if bytes exceed the confirmed size. Hostile-tar fixture test |
| 4 | Terminal escape injection via text/filenames (CVE-2023-43620) | Strip C0/C1 control chars when stdout is a TTY |
| 5 | "Same public IP = same LAN" wrong under CGNAT, offices, IPv4/IPv6 split; firewall prompts; local IP leak (CVE-2023-43618) | Cut LAN direct from v1. Later: encrypted IP hints, race candidates vs relay, accept only after PAKE |
| 6 | Relay buffering undefined: slow receiver fills RAM; held requests hit 524 at 125 s | Max K (~4) chunks per room in memory; full → 429/202 + Retry-After; ~4 MB chunks; 10 min expiry for pairing only |
| 7 | stdin/stdout ambiguity in cron/CI/ssh | Explicit args win over stdin; prompt via /dev/tty (CONIN$); no TTY → require `-y`; no args + TTY stdin → error; binary stdout on Windows |
| 8 | Code/text leak via argv (`ps`, shell history) (CVE-2023-43621) | Also accept code/text from stdin or prompt; document |
| 9 | `curl \| sh` from the self-hosted box = whoever owns the box owns every install | Serve `install.sh` from GitHub; wrap in `main(){...}; main`; verify SHA-256 + minisign (or GitHub attestation); install to `~/.local/bin` without sudo |
| 10 | Self-update: custom `-s` server could push binaries; Windows can't overwrite running exe; Defender false positives | Cut `update` from v1 (print install command). Later: GitHub only, signature check, no downgrade, rename-then-replace on Windows |
| 11 | Cloudflare CDN terms on large files; a service token baked into the CLI becomes public | Personal use + size cap; don't rely on Access service tokens |
| 12 | Word generation | CSPRNG with rejection sampling; no word equals a subcommand; no duplicates or pairs within edit distance 1; case-insensitive input |

## Proposed v1 cuts

WebSocket fast path, LAN direct, self-update, config file (flag + env var suffice).
Keep chunked HTTP relay; resume = retry a chunk within one process.

## Critic's recommended answers

- PAKE in v1: yes.
- Nameplate: word 1.
- Max size: ≤2 GB, enforced at relay.
- Audience: personal; IP rate limit on `CF-Connecting-IP` (IPv6 by /64).

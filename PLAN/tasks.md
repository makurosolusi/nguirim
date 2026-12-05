# nguirim v1 — task tracker

Source of truth for progress. Plan: `PLAN/v1-plan.md`. Update the status column as work lands.
Status: todo · doing · review · done · blocked

| ID | Task | Owner role | Branch | Depends on | Status |
|---|---|---|---|---|---|
| P0 | `git init`, `.gitignore` (.env*, dist/, node_modules, *.key), initial commit of RND/ + PLAN/ | manager | main | — | done |
| S1 | (cut — docs settled Bun.Archive) | — | — | — | done |
| S2 | Spike: request-body streaming, long-poll, WS through `cloudflared` quick tunnel | coder | spike/tunnel | — | doing |
| S3 | Spike: binary sizes + cold start, all targets, `--minify`/`--bytecode`, `--asset` embed | coder | spike/binary | — | doing |
| S4 | Spike: noble ristretto255 vs CPace draft-21 B.3 vectors (gate for T1) | coder (opus) | spike/cpace | — | done |
| S5 | Spike: Android binary in termux-docker | coder | spike/android | — | doing |
| T0 | Foundation: workspaces, tsconfig, biome, CI, `packages/shared` | coder | feature/foundation | P0 | done |
| T1 | Crypto: CPace, session keys, STREAM AEAD | coder (opus) | feature/crypto | T0, S4 | doing |
| T2 | Server: rooms, mailbox, relay HTTP/WS, rate limit, web route | coder | feature/server | T0 | doing |
| T4 | Archive: tar writer/reader, extract policy, hostile fixtures | coder | feature/archive | T0 | doing |
| T6 | Web landing: Vite + React + shadcn, embedded in server | coder | feature/web | T0 | todo |
| T7a | Build scripts, `build:binary(:all)`, SHA256SUMS, install.sh, release.yml | coder | feature/build | T0 | todo |
| T3 | Transport: mailbox client, session, LAN, WS, HTTP, channel picker | coder (opus) | feature/transport | T1, T2 | todo |
| T5 | CLI UX: args, config, send/receive, tty, clipboard, stdin, progress | coder | feature/cli | T0 (fakes), then T1, T3, T4 | todo |
| T7b | Self-update + minisign verify, release signing | coder | feature/update | T5, T7a | todo |
| QA | Tester: end-to-end as a user (text, clipboard, files, folder; LAN/WS/HTTP; via tunnel) | tester | — | T5, T7b | todo |
| DOC | README, CHANGELOG 0.1.0, docs/protocol.md | writer + manager | docs/v1 | QA | todo |

Every track: reviewer pass before merge to `main`; merge only with tests green.

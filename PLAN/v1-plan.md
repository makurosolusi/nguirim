# nguirim v1 implementation plan

Date: 2026-12-06 · Author: architect (rnd), saved by manager · Status: approved for implementation (owner, sleep mode).
Spec: `RND/concept.md` v0.2. Research: `RND/*.md`. Progress tracker: `PLAN/tasks.md`.

## Guiding principle (owner, 2026-12-06): as light and as fast as possible

- Lightest: two runtime deps only (`elysia`, `@noble/curves`); no framework where Bun/Web APIs suffice;
  binaries built with `--minify` (and `--bytecode` if S3 shows faster startup); landing page static, tiny JS.
- Fastest: LAN direct first; streaming end to end (never load a whole file in memory); 64 KiB AEAD records;
  WS before HTTP chunks; CLI cold start measured in S3 (budget: < 150 ms to first output on macOS arm64).
- Budgets checked in CI: CLI binary size reported per target; web dist JS ≤ 100 KB gzip.

## Guiding principle (owner, 2026-12-06): personal tool, zero friction

Security stays, but it must be invisible. Nothing the owner has to configure, confirm or remember.
These override stricter wording elsewhere in this plan and in `RND/concept.md`:
- **No confirm prompt by default.** Receiving just works; `--ask` opts in to a prompt. No `-y` needed anywhere,
  no `/dev/tty` requirement in pipes/cron.
- **Never fail because a file exists:** auto-rename (`report (1).pdf`, `photos (1)/`). `--force` overwrites.
  A single file lands directly in cwd; a folder lands as that folder (no extra wrapper subfolder).
  Extraction safety rules still apply silently (O_EXCL + rename, path checks).
- **Code input is forgiving:** case-insensitive, accepts `-`, space or `.` as separators, no quotes needed,
  and autocorrects a single typo per word (the wordlist guarantees edit distance > 1, so it's unambiguous).
- **Server: zero config.** `./nguirim-server` runs with sane defaults; every env var is optional. Rate limits
  generous enough never to hit in personal use.
- **CLI: zero config.** Default server baked in; `-s` / `NGUIRIM_SERVER` only to override; config file optional.
- **Install:** one `curl … | sh`; signature checked if `minisign` exists, never required.
- Errors are one plain sentence with the fix (e.g. "Code expired — ask the sender to run send again").

## Design facts settled by the docs

- `Bun.Archive` has no streaming API; `extract()` overwrites and follows in-target symlinks → breaks
  O_EXCL / byte-cap / no-symlink rules. Plan: own small tar reader/writer (ustar + PAX path); `modern-tar` as backup.
- Server needs a global relay memory budget (~300 nameplates × 16 MiB worst case ≈ 4.8 GB).
- `Bun.serve` idle timeout defaults to 10 s → set `idleTimeout: 30` for 25 s mailbox long-polls.
- CPace: draft-irtf-cfrg-cpace-21, Appendix B.3 ristretto255/SHA-512 test vectors. `@noble/curves` v2 exports
  `ristretto255`/`ed25519`. Bun `--asset` embeds a directory.

## 0. Recommendation

4 workspace packages: `shared`, `server`, `cli`, `web`. Only the CLI does crypto; the server is an untrusted
pipe + mailbox and never sees keys. Two layers:
- **Mailbox:** plain HTTP long-poll; carries PAKE and encrypted control messages.
- **Data channel:** one opaque, offset-addressed ciphertext stream (STREAM AEAD) over LAN TCP, WebSocket or chunked HTTP.

Transports never parse payload; crypto never knows transports. Runtime deps: `elysia`, `@noble/curves`.

## 1. Repo layout

```
package.json            workspaces, scripts: test, typecheck, lint, build:web, build:binary, build:binary:all
tsconfig.base.json      strict TS shared by packages
biome.json              lint + format config
install.sh              POSIX installer: main(){...}; main, verify SHA256 + minisign, ~/.local/bin
CHANGELOG.md / README.md / docs/protocol.md   user docs; protocol.md = section 2, kept as contract
.github/workflows/ci.yml       test + typecheck + lint + build on PR
.github/workflows/release.yml  tag → cross-compile CLI + server targets → draft release + SHA256SUMS
scripts/build-binary.ts         bun build --compile (current | --all), --minify, embeds web via --asset
scripts/sha256sums.ts           writes SHA256SUMS for dist/ binaries
packages/shared/src/
  index.ts                re-exports only
  wordlist.data.ts        ~300 Indonesian animal/fruit words
  code.service.ts         generateSecretWords(), pickWord(), parseCode(); CSPRNG + rejection sampling
  protocol.constants.ts   sizes, timeouts, header lengths
  protocol.types.ts       mailbox/control message types, ErrorCode enum, HTTP error body type
packages/server/src/
  main.ts                 entry: load config, start Bun server with Elysia app
  server.config.ts        env parsing + defaults
  app.route.ts            composes Elysia app, error mapper → ErrorCode JSON
  room.store.ts           in-memory rooms, nameplate allocation, tokens, TTL GC
  room.route.ts           POST /rooms, POST /rooms/:np/join, DELETE /rooms/:np
  mailbox.service.ts      per-side ordered queues + long-poll waiters
  mailbox.route.ts        POST/GET /rooms/:np/mailbox
  relay-buffer.service.ts bounded chunk store per room + global budget + per-transfer cap
  relay-http.route.ts     PUT/GET /rooms/:np/chunks/:i
  relay-ws.route.ts       /rooms/:np/ws pipe with bounded queue, ack forwarding
  ratelimit.service.ts    token bucket keyed by CF-Connecting-IP (IPv6 → /64)
  web.route.ts            serves embedded landing assets
packages/cli/src/
  main.ts, cli.args.ts, cli.config.ts, send.command.ts, receive.command.ts
  crypto/{cpace,session-keys,stream-aead}.service.ts
  transport/{mailbox.client,session.service,relay-http.client,relay-ws.client,lan.service,channel.service}.ts
  archive/{tar-writer,tar-reader,extract-policy,extract}.service.ts
  io/{tty.service,clipboard.service,stdin.service,progress.view}.ts
  update/{update.command,release.client,minisign.service,exe-replace.service}.ts
packages/*/test/                 bun test, mirrors src names; fixtures in test/fixtures
packages/web/                    Vite + React + shadcn: sections Hero, Install, HowItWorks, Security
```

## 2. Protocol (v1, paths under `/v1`, JSON errors, `Cache-Control: no-store`)

### 2.1 Code and CPace
- Code `np-w2-w3`: server assigns nameplate `np`; sender generates `w2-w3`; input lowercased/trimmed.
- CPace draft-21, ristretto255, SHA-512, initiator = sender. PRS = utf8(`w2-w3`), CI = lv_cat("nguirim-v1", np),
  sid = 16 random bytes (sender), ADa = "nguirim-v1/s", ADb = "nguirim-v1/r". Abort on identity/invalid points.
- HKDF-SHA256(ikm = ISK, salt = sid): `nguirim/v1/confirm/s|r` (HMAC over Ya||Yb), `nguirim/v1/mbox/s2r|r2s`
  (AES-256-GCM, nonce = 0u32||seq u64, AAD "nguirim/v1/mbox"), `nguirim/v1/lan`.

### 2.2 Session flow
| # | Who | Action |
|---|---|---|
| 1 | S | `POST /rooms` → `{nameplate, token, expiresAt}`; post `{t:"pake", sid, y, ad}`; print code |
| 2 | R | `POST /rooms/:np/join` → `{token}` (second join 409 `ROOM_CLAIMED` = one guess per room); poll S's pake; post pake + confirm |
| 3 | S | verify confirm; fail → `abort WRONG_CODE`, delete room, exit 3 with alert; ok → confirm, sealed `offer`, sealed `lan-hints` |
| 4 | R | verify confirm (fail exit 3); LAN probe; prompt (files) or skip (text); sealed `accept`/`reject`, sealed `transport{via}` |
| 5 | both | data stream; R verifies last record, extracts, sealed `done{ok}`; S deletes room |

### 2.3 Messages
| Layer | Type | Fields |
|---|---|---|
| mailbox plain | `pake` | `sid?`, `y` b64 32 B, `ad` b64 |
| mailbox plain | `confirm` | `mac` b64 32 B |
| mailbox plain | `abort` | `code` |
| mailbox plain | `sealed` | `seq`, `ct` (per-direction seq; replay/gap → `INTEGRITY`) |
| sealed | `offer` | `kind: files\|text`, `name`, `fileCount`, `bytes`, `wireBytes` |
| sealed | `accept` / `reject` | — |
| sealed | `lan-hints` | `addrs: {host, port}[]` |
| sealed | `transport` | `via: lan\|ws\|http` (R decides) |
| sealed | `done` | `ok`, `code?` |

### 2.4 Data stream
- Header 52 B: `"NGRM"` | ver u8=1 | rsv(3) | recordSize u32 BE = 65536 | totalPlain u64 BE | salt(32).
- Key: HKDF-SHA256(ISK, salt, "nguirim/v1/data/s2r") → AES-256-GCM.
- Record i: ≤ recordSize plaintext + 16 B tag; nonce = 0u32||u64 i; AAD = SHA-256(header)||u64 i||u8 last.
  Empty payload = one empty record with last=1.
- Receiver: `totalPlain` must equal `offer.bytes`; early end, trailing bytes, reorder or bad tag → `INTEGRITY`, exit 4.
- wireBytes = 52 + totalPlain + 16·max(1, ceil(totalPlain/65536)).
- Payload: files = tar (always); text = UTF-8. Stdin spooled to temp file first (known size).

### 2.5 Endpoints
| Endpoint | Auth | Behaviour |
|---|---|---|
| `POST /rooms` | rate-limited | 201; 503 `ROOMS_FULL` |
| `POST /rooms/:np/join` | rate-limited | 200 `{token}`; 404 / 409 / 410 |
| `POST /rooms/:np/mailbox` | Bearer | ≤ 64 KiB → 204 |
| `GET /rooms/:np/mailbox?after=n` | Bearer | 200 messages or 204 after 25 s |
| `PUT /rooms/:np/chunks/:i` | sender | ≤ 4 MiB; 201 / 200 dup / 429 `BUFFER_FULL` + Retry-After / 413 |
| `GET /rooms/:np/chunks/:i` | receiver | 200 (frees < i) / 202 + Retry-After / 410 |
| `DELETE /rooms/:np` | either | 204 |
| `GET /rooms/:np/ws` | Bearer header | WS pipe |
| `GET /healthz`, `GET /*` | none | health; landing |

- **WS:** S→R `[u64 offset][≤1 MiB]`; R→S `{t:"ack", offset}` per 1 MiB; sender ≤ 8 MiB unacked; server ≤ 16 MiB
  per room else close 4429; ping 20 s; reconnect ×5 backoff 0.5→8 s, rewind to last ack; no mid-transfer switch to HTTP.
- **HTTP:** chunk i = wire bytes [i·4 MiB, …); receiver computes last index from `wireBytes`.
- **LAN:** S listens `0.0.0.0:0`; R dials all hints in parallel, cap 1500 ms; HMAC challenge with kLan both ways,
  then raw wire bytes; bad MAC closes; no resume on LAN (failure → exit 6).

### 2.6 Errors and limits
| ErrorCode | HTTP | Exit |
|---|---|---|
| `BAD_REQUEST` | 400 | 2 |
| `UNAUTHORIZED` | 401 | 1 |
| `ROOM_NOT_FOUND` / `ROOM_EXPIRED` / `ROOM_CLAIMED` | 404/410/409 | 1 |
| `TOO_LARGE` | 413 | 1 |
| `RATE_LIMITED` / `BUFFER_FULL` | 429 | retried; 6 if persistent |
| `ROOMS_FULL` | 503 | 6 |
| `WRONG_CODE` | — | 3 |
| `INTEGRITY` | — | 4 |
| `REJECTED` | — | 5 |
| network / timeout | — | 6 |
| `UNSAFE_ARCHIVE` | — | 7 |

| Limit (server env-overridable) | Value |
|---|---|
| `PAIRING_TTL_S` | 600 |
| `ROOM_IDLE_TTL_S` | 120 (polls count; transfer itself unlimited) |
| `MAILBOX_POLL_S` / Bun `idleTimeout` | 25 / 30 |
| chunk / per-room buffer / `RELAY_BUFFER_BUDGET_BYTES` | 4 MiB / 4 chunks / 256 MiB |
| `MAX_TRANSFER_BYTES` | 2 GiB |
| client request timeout / LAN probe / WS ping | 60 s / 1500 ms / 20 s |
| rate limits create / join | 10/min, 20/min per IP (/64) |

## 3. Dependencies
| Package | Where | Reason | Alternative not taken |
|---|---|---|---|
| `elysia` ^1.4 | server | owner's choice; routing, WS, `.handle()` tests | plain `Bun.serve` |
| `@noble/curves` ^2 | cli | ristretto255 (CPace), ed25519 (minisign); audited | libsodium-wasm; unaudited PAKE libs |
| react, vite, tailwind, lucide-react, shadcn deps | web (build only) | owner's stack; only static output ships | plain HTML |
| typescript, @types/bun, @biomejs/biome | dev | typecheck; one lint+format tool | eslint + prettier |

Native: WebCrypto (AES-GCM, HKDF, HMAC), `Bun.CryptoHasher` (SHA-512, BLAKE2b), `util.parseArgs`, Bun `WebSocket`,
own tar (~250 lines).

## 4. Milestones
| M | Content | Exit criterion |
|---|---|---|
| M0 spikes (`spikes/`, not merged) | S1 confirm Bun.Archive limits (1 h). S2 real Tunnel: 4 MiB PUT, 25 s long-poll, `maxRequestBodySize`, WS 1 MiB frames + 10 min idle, Bun WS client headers. S3 binary sizes all targets with `--minify`, `--asset` embed. S4 noble ristretto derivation reproduces B.3 generator and Ya. S5 Android: run the `bun-linux-*-android` CLI build in a Termux environment (termux-docker image, matching arch) — `nguirim -v`, a loopback send/receive, clipboard error path. S2 uses a local `cloudflared` quick tunnel (trycloudflare.com) when the owner's Tunnel is unavailable | one-page result each in `spikes/RESULTS.md`; S4 must pass before T1 continues |
| M1 foundation | T0 merged | `bun test` + typecheck green |
| M2 parallel | T1, T2, T4, T6, T7a | each track green |
| M3 integration | T3, then T5 | end-to-end send/receive over LAN, WS, HTTP vs in-process server |
| M4 release | T7b, README, CHANGELOG 0.1.0, docs/protocol.md | signed draft release installs via `install.sh`; `nguirim update` verified |

## 5. Parallel tracks
| Track | Owns | Depends on |
|---|---|---|
| T0 foundation | root files, `packages/shared/**` | — (first) |
| T1 crypto | `cli/src/crypto/**` + tests | T0 |
| T2 server | `packages/server/**` | T0 |
| T3 transport | `cli/src/transport/**` + tests | T1 + T2 interfaces |
| T4 archive | `cli/src/archive/**` + tests/fixtures | T0 |
| T5 CLI UX | `cli/src/{main,cli.args,cli.config,send.command,receive.command}.ts`, `cli/src/io/**`, `cli/package.json` | T1/T3/T4 (fakes first) |
| T6 web | `packages/web/**` | — |
| T7 build/release | `scripts/**`, `release.yml`, `install.sh`, `cli/src/update/**` | T0; T7b after T5 |

Merge order: T0 → T1/T2/T4/T6/T7a → T3 → T5 → T7b. README/CHANGELOG/protocol.md written once at M4.

### Interfaces
```ts
parseCode(input: string): { nameplate: string; password: string }
generateSecretWords(): string; pickWord(): string
cpaceStart(p: { prs; ci; sid; ad }): { y; finish(peerY, peerAd, role): Uint8Array /*ISK*/ }
deriveSessionKeys(isk, sid): Promise<SessionKeys>
sealControl(k, dir, seq, msg): Promise<Uint8Array>; openControl(...)
createSealStream(isk, totalPlain: bigint): TransformStream<Uint8Array, Uint8Array>
createOpenStream(isk, expectedPlain: bigint): TransformStream<Uint8Array, Uint8Array>
wireBytes(totalPlain: bigint): bigint
openSession(server: URL, role: "send"|"receive", code?): Promise<Session>
openSendChannel(s, wireBytes): Promise<WritableStream<Uint8Array>>
openReceiveChannel(s, wireBytes): Promise<ReadableStream<Uint8Array>>
planTar(paths): Promise<TarPlan>; createTarStream(plan): ReadableStream<Uint8Array>
extractTar(src, destParent, maxBytes): Promise<{ dir; files }>
verifyMinisign(data, sig, pubKey): { trustedComment }
```
Server env: `PORT`, `HOST`, `PAIRING_TTL_S`, `ROOM_IDLE_TTL_S`, `MAX_TRANSFER_BYTES`, `ROOM_BUFFER_CHUNKS`,
`RELAY_BUFFER_BUDGET_BYTES`, `TRUST_CF_HEADER`, `RATE_CREATE_PER_MIN`, `RATE_JOIN_PER_MIN`.
CLI: `NGUIRIM_SERVER`, `NO_COLOR`, `$XDG_CONFIG_HOME/nguirim/config.json` (`%APPDATA%` on Windows). No database.

## 6. Test plan (`bun test --cwd packages/<pkg>`)
| Track | Tests |
|---|---|
| T0 | wordlist ~300 unique, `^[a-z]+$`, no subcommand/flag words, pairwise Levenshtein > 1; parseCode case/whitespace/bad shapes; rejection sampling with boundary fake RNG |
| T1 | CPace B.3 vectors (generator, Ya, Yb, K, ISK, invalid points abort); same/different password; STREAM round-trip 0, 1, R-1, R, R+1, 3R+5; drop final / swap / bit flip / truncated header / trailing bytes / total mismatch → `INTEGRITY`; direction keys isolated; control seq replay/skip rejected |
| T2 | `app.handle`: create/join, 409, 410 (injected clock), 401, long-poll wake/timeout, PUT idempotent, 5th chunk 429, GET frees, 413, global budget, rate limit incl. /64, landing served; WS on `Bun.serve({port:0})`: forwarding, acks, overflow 4429 |
| T3 | handshake; wrong password → exit 3 both sides; LAN on 127.0.0.1; wrong LAN key rejected; unreachable hint → relay within 1.6 s; WS killed mid-transfer resumes byte-identical; HTTP survives forced 429/202; throttled receiver (256 MiB at ~2 MiB/s): server buffer ≤ per-room cap, sender RSS growth < 64 MiB |
| T4 | round-trip tree (nested, empty dir/file, Unicode, PAX long path); size matches; hostile fixtures (`../x`, `/abs`, `C:\x`, `C:x`, UNC, `a\..\..\b`, `CON`, `nul.txt`, `x:stream`, symlink, hardlink, devices, fifo, 4777 mode, case & NFC/NFD collisions, duplicate path, PAX `path`/`linkpath`, GNU `L`, bad checksum, truncated, over maxBytes, existing target) → `UNSAFE_ARCHIVE`, nothing outside dest; 500-flip mutation test |
| T5 | args beat stdin; no args + TTY stdin → exit 2; no TTY without `-y` → error; server precedence; C0/C1 strip; NO_COLOR; clipboard per platform (incl. termux); e2e text→stdout, folder, existing folder → new subfolder unless `--force` |
| T6 | `build:web` succeeds; dist size budget (static: Rule 3 exception) |
| T7 | minisign valid/tampered file/tampered comment/wrong key/version≠tag; downgrade refused; asset per platform incl. android; Windows rename in temp dir; `shellcheck install.sh` |

Full run: `bun test && bun run typecheck && bun run lint && bun run build:binary`.

## 7. Risks
| Risk | Settled by |
|---|---|
| noble ristretto derivation ≠ draft | S4 day 1 vs B.3; mismatch → stop and escalate |
| Tunnel limits WS / long-poll | S2; HTTP chunk fallback; polls 25 s < 125 s |
| Server OOM | global budget → 429; per-IP create limit; 503 `ROOMS_FULL` |
| Room squatting (~300 nameplates) | rate limits, 600 s pairing TTL, 120 s idle GC |
| Tar escape | pure policy module, hostile fixtures, mutation test, O_EXCL, new subfolder |
| Binary size (84 MB hello world) | S3 with `--minify`; compressed release archives |
| Firewall prompt when sender listens | relay still completes; README note |
| AV flags / exe lock on update | rename-then-replace, `.old` cleanup; documented |
| Draft-21 changes | pin version in comment; vectors in repo |
| Termux clipboard needs Termux:API | detect missing binary, clear error; documented |

## Decisions taken by the manager in sleep mode (owner may revisit)
1. **Q1 minisign key:** offline key on the owner's machine, never in CI. Generated at
   `~/.minisign/nguirim.key` (outside the repo); public key committed. Owner should add a password / rotate.
2. **Q2 `install.sh`:** always verifies SHA-256; verifies the minisign signature when `minisign` is present,
   otherwise prints a warning (keeps install one-line). `nguirim update` always verifies the signature (built in).
3. **Q3 Windows:** no `install.ps1` in v1; manual download, then `nguirim update`.

## Definition of done for this sleep session
- All tracks merged to `main` locally (feature branches per track, reviewed, tests green).
- `bun test && bun run typecheck && bun run lint && bun run build:binary:all` green.
- Proven end to end: local server + CLI send/receive of text, clipboard, multiple files and a folder over LAN,
  WS and HTTP; once through a `cloudflared` quick tunnel.
- Signed `dist/` with `SHA256SUMS` + `.minisig`; `install.sh` works against a local release base URL.
- Not done without the owner: creating/pushing the GitHub repo, tagging a release, deploying the server,
  pointing the domain. Queued in the sleep report.

## Amendments from plan review (critic, 2026-12-06) — these override earlier sections

Rejected: "no Bun Android target" — wrong. Verified locally: `bun build --compile --target=bun-linux-aarch64-android`
produces a bionic ELF (`/system/bin/linker64`); Bun v1.4.5 releases ship `bun-linux-{aarch64,x64}-android`. S5 and the
Android release targets stay.

1. **LAN handshake (anti-reflection):** S→R `Ns`; R→S `Nr ‖ HMAC(kLan, "r" ‖ Ns ‖ Nr)`; S→R `HMAC(kLan, "s" ‖ Nr ‖ Ns)`.
   Constant-time compare; 2 s handshake timeout. Test: reflection rejected.
2. **LAN socket select:** R sends one byte `0x01` on the winning authenticated socket and closes the rest; S streams only
   on that socket; listener closes after the first select.
3. **No re-encryption on resume:** WS/HTTP retransmit buffered ciphertext only (≤ 8 MiB window / in-flight chunk).
   `createTarStream` errors if a file's size or mtime changes while streaming. Tests in T3/T4.
4. **Abort authenticity:** plain `abort` accepted only before confirm; after confirm only sealed `done{ok:false, code}`. T3 test.
5. **Room liveness during LAN:** both sides keep a mailbox long-poll open until `done`; S waits ≤ 60 s for `done` after the last byte.
6. **Transport fallback:** R tries WS then sends `transport{via}`; if S's WS fails before the first byte, S sends sealed
   `transport{via:"http"}`. Never switch after the first byte.
7. **Autocorrect:** correct a word only if exactly one wordlist entry is within edit distance 1; otherwise print
   "did you mean A or B?". Runs client-side before PAKE (costs no guess). T0 test for ambiguous input.
8. **Zero-friction wording wins:** §2.2 row 4 = prompt only with `--ask`. T5 tests: default auto-accept; `--ask` prompts;
   existing name → `x (1)` via O_EXCL loop; `--force` overwrites. No `-y` requirement anywhere.
9. **Invisible guards:** extract into `.nguirim-tmp-*` in the destination parent and rename to the final (auto-renamed)
   name only after the last record verifies; delete on `INTEGRITY`. Check free disk space ≥ `offer.bytes` before accepting.
10. **Rate limit behind the tunnel:** trust `CF-Connecting-IP` by default when the TCP peer is loopback.
11. **Ownership:** T0 creates every `package.json` with its deps (incl. `@noble/curves` in cli). T7b may edit `cli/src/main.ts`
    and `cli/src/cli.args.ts` to wire `update`. T5 starts in M2 against fakes.
12. **Lighter:** cut S1 (docs settled Bun.Archive). Drop the `ad` field from `pake` (ADs are constants). Sign only
    `SHA256SUMS` (version in trusted comment). Landing page prerendered to static HTML with near-zero JS.
13. **Spec gaps:** header rejects `recordSize ≠ 65536`; strip C0/C1 only when stdout is a TTY; `install.sh` honours
    `NGUIRIM_RELEASE_BASE` (local release check).
14. **Dev signing key:** the key generated in sleep mode is a **dev key**; the owner generates the real key before tagging 0.1.0.
    The public key is read from a file at build time.

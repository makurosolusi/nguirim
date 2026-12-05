# nguirim 0.1.0 QA report

Machine: macOS arm64, compiled binaries from `bun run build:binary`, two temp dirs as "devices", local server on 127.0.0.1.
All received data was compared by sha256 (folders by a tree fingerprint including empty dirs). Timings are wall clock on loopback.

## Matrix

| Case                                                    | Transport       | Result                                                                              | Time                                                                                 |
| ------------------------------------------------------- | --------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| text `-t`, multi-line + Unicode + quotes                | LAN             | PASS (byte-identical)                                                               | 0.1 s                                                                                |
| stdin pipe 1 MB random                                  | LAN             | PASS                                                                                | 0.07 s                                                                               |
| clipboard send `-c` / receive `-c`                      | LAN             | PASS (clipboard was empty before; restored)                                         | 0.06 s                                                                               |
| 50 MB random file                                       | LAN / WS / HTTP | PASS / PASS / PASS                                                                  | 0.34 s / 0.26 s / 3.84 s                                                             |
| folder (nested, empty dir, Unicode names, 0-byte file)  | LAN / WS / HTTP | PASS x3, identical tree                                                             | 0.08 / 0.10 / 0.27 s                                                                 |
| multiple files                                          | LAN             | PASS                                                                                | 0.1 s                                                                                |
| existing name                                           | LAN             | PASS: `f1 (1).txt`, `f1 (2).txt`; folder -> `tree (1)`                              | -                                                                                    |
| `--force` file / folder                                 | LAN             | PASS (file overwritten; existing folder is replaced, extra files in it are removed) | -                                                                                    |
| `-o dir` (existing and missing, nested)                 | LAN             | PASS (missing dir is created)                                                       | -                                                                                    |
| wrong word (valid word, wrong)                          | LAN             | PASS: both sides exit 3, clear messages                                             | -                                                                                    |
| unknown word                                            | -               | PASS: exit 2 "Unknown word 'x'"                                                     | -                                                                                    |
| unknown/expired code (valid words)                      | -               | PASS: exit 1 "No transfer with that code"                                           | -                                                                                    |
| typo autocorrect (+1 letter, -1 letter), UPPERCASE code | LAN             | PASS                                                                                | -                                                                                    |
| `--ask` answered `n` (real pty)                         | LAN             | PASS: receiver and sender exit 5, nothing written                                   | -                                                                                    |
| `--ask` without a TTY                                   | -               | exit 2 "No terminal to ask on" (reasonable)                                         | -                                                                                    |
| SIGINT sender, 400 MB mid-transfer                      | LAN             | PASS: sender 130, receiver exit 6, no `.nguirim-tmp-*`                              | -                                                                                    |
| SIGINT sender / receiver, 50 MB                         | HTTP            | PASS exit codes, no temp left (see bug 2 for the message)                           | -                                                                                    |
| `-v`, `-h`                                              | -               | PASS                                                                                | cold start `-v` 0.04 s (first run after fresh install 0.66 s, macOS first-exec scan) |

## Cloudflared quick tunnel (server on localhost)

| Case                                   | Result                                                        | Time                       |
| -------------------------------------- | ------------------------------------------------------------- | -------------------------- |
| text, transport unset                  | PASS, via LAN (both devices are on this machine, so LAN wins) | 3.3 s                      |
| 20 MB, transport unset                 | PASS, via LAN                                                 | 3.9 s                      |
| text, `relay`                          | PASS, via relay                                               | 4.2 s                      |
| 20 MB, `relay`                         | PASS (identical), via relay                                   | 52.8 s (~0.4 MB/s)         |
| 20 MB forced `ws` / 5 MB forced `http` | PASS                                                          | 54.2 s / 7.7 s (~0.7 MB/s) |

The relay speed is probably bound by the uplink to Cloudflare from this network (every byte goes up and down through the tunnel); not verified as a code issue.
cloudflared was killed afterwards.

## Release / install

- `bun run build:binary:all`: 22 files plus `SHA256SUMS`, built twice (pre and post merge of main). OK.
- `bun scripts/sign-release.ts dist`, `minisign -Vm dist/SHA256SUMS -p keys/nguirim.pub`: "Signature and comment signature verified"; `shasum -c SHA256SUMS` all OK.
- `NGUIRIM_RELEASE_BASE=http://127.0.0.1:18090 NGUIRIM_INSTALL_DIR=<tmp> sh install.sh`: downloaded `.xz`, "Signature OK (nguirim 0.1.0)", installed; `-v` = 0.1.0; folder transfer with the installed binary PASS.
- Self-update: built and signed a 0.1.1 set (temporary version edit, reverted, not committed). `nguirim update` -> "Updated nguirim 0.1.0 -> 0.1.1." (0.4 s), `-v` = 0.1.1, second `update` -> "Already up to date (0.1.1).", transfer after update PASS.
- NOT RUN: tampered binary / bad signature during `update`; non-darwin binaries were built but not executed.
- Note: the signed version comes from `packages/cli/package.json` at signing time, so sign with the same checkout that built the release (a mismatch makes `update` say "Already up to date").

## Bugs

1. LOW, FAIL test: **Announced size is the tar size, not the content size.** Repro: `nguirim send f.txt` (2-byte file); receiver prints `Receiving f.txt (2.0 KB)`, sender `Sent 1 file (2.0 KB)`. Expected `(2 B)`. Cause: `send.command.ts` `filesSource` uses `plan.totalBytes` (tar bytes incl. 512-byte headers and padding). Misleading for small files and wrong for many small files. Test: `packages/cli/test/e2e/cli.e2e.test.ts` "receiver announces the real content size of a tiny file" (fails on purpose). Note the offer value may also drive the free-disk check, so check before changing.
2. LOW (no test): **Misleading receiver message when the sender is interrupted over HTTP/relay.** Ctrl-C on the sender mid-transfer (`NGUIRIM_TRANSPORT=http`) makes the receiver print "No transfer with that code" (exit 1). Over LAN it prints "Network problem..." (exit 6). Expected something like "The sender cancelled". Exit is non-zero and no temp files remain, so only the wording is wrong.
3. LOW: **Build warning.** `--bytecode failed, building without it` (top-level `await` in `packages/cli/src/main.ts`). The build handles it by falling back; bytecode (faster cold start) is never used. Cold start is 40 ms anyway.
4. INFO: **Rate limit 10 room creations/min per IP** (`RATE_CREATE_PER_MIN`). Hit during rapid testing: sender exits 6 with no code. Several devices behind one NAT (office/school) share the limit. Consider whether the sender message explains this.
5. INFO: `--force` on a folder replaces the whole existing folder (extra files in it are deleted) rather than merging. Decide if that is intended; document it.

## Automated tests

`packages/cli/test/e2e/cli.e2e.test.ts` (about 3 s, real `bun src/main.ts` processes against an in-process relay): folder round trip over lan/ws/http, auto-rename x2, `--force`, wrong code exit 3, typo autocorrect, SIGINT mid-transfer with no temp files, and the failing size test (bug 1).

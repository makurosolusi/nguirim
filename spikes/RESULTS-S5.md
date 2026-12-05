# S5 — Android build in a Termux environment

Bun 1.4.2, host macOS arm64, OrbStack Docker (aarch64). Builds: `bun build --compile --minify --target=bun-linux-aarch64-android` (CLI, CLI `--bytecode`, server with `--asset=static`). Source: `spikes/binary/src/`.

## Environment

- Image: the `termux/termux-docker:aarch64` rootfs (single 49 MB layer, config: `/entrypoint.sh`, Termux env vars). **`docker pull` hung** (no output for 10+ min, repeated; the registry itself answered via curl, so the OrbStack proxy path is the suspect). Worked around by downloading the same layer blob (`sha256:42c9c0d7…`) with curl and `docker import` with the original ENV/ENTRYPOINT/WORKDIR → `termux-local:aarch64`. Same rootfs; not the official tag, but identical content.
- Inside: `uname -m` = aarch64, `/system/bin/linker64` present, Termux `$PREFIX` with 400 binaries, user `system` available. It is a real arm64 Linux kernel (OrbStack VM) with Android userland, **not a real Android kernel/SELinux**, so it proves "bionic binary + linker64 + Termux userland runs", not device-specific restrictions.
- Gotcha: running a binary from a `-v` bind mount failed: `sh: 1: /opt/nb/cli: Operation not permitted`. Copying it in with `docker cp` (to `/data/local/tmp`) and `chmod 755` worked. Mount-specific (noexec-like), not a Bun problem.

## Results (all run as root and, for the CLI selftest, also as `system`)

| check | result |
|---|---|
| `cli -v` | `0.0.0-spike`, rc 0 |
| `cli-bc -v` (`--bytecode`) | same, rc 0 |
| `cli --selftest` (and `cli-bc`) | `{"aes":"hello","ristretto":"e882b131016b52c1","net":"ping","fetch":"http-ok","ws":"wsping"}` rc 0. Covers HKDF + AES-GCM round trip, ristretto255 `BASE*5`, `node:net` server+client on 127.0.0.1, `Bun.serve` + `fetch` + `WebSocket` loopback. Ristretto hex identical to the macOS build. |
| server (`--asset=static`) | runs; `import.meta.dir`=`/$bunfs/root`, `Bun.embeddedFiles` lists 3 files; `/health` `/` `/app.css` `/sub/x.txt` all 200 with correct bodies |
| cold start `-v` (30-run shell loop, includes fork) | plain ~14 ms, `--bytecode` ~8 ms (VM, 8 cores) |
| clipboard: `termux-clipboard-get` | **not present** (Termux:API package not installed in the image; the base image has `termux-open`, `termux-open-url`, etc., but no `termux-clipboard-*`) |
| clipboard: spawn of a missing binary | `Bun.spawn(["termux-clipboard-get"])` throws synchronously: `Error ENOENT Executable not found in $PATH: "termux-clipboard-get"` (`code === "ENOENT"`). Clean, catchable. No crash, no partial output. |

No failures in the executed checks.

## Not verified

- Real device behaviour: the actual `termux-clipboard-get` (needs the Termux:API app + `pkg install termux-api`), real Android seccomp/SELinux, `/proc` and network permission differences, DNS (`/etc/resolv.conf` is absent on real Termux; test `fetch` to a real host on a phone).
- `linux-x64-android` was built (S3) but not run.
- Termux base image ships `xz` and `gzip`, so `.tar.xz` archives extract in stock Termux (checked: `xz`, `unxz`, `gzip`, `curl` in `$PREFIX/bin`).

## Recommendations

1. Keep the Android targets: the bionic build runs as-is in a Termux userland. `--bytecode` also works there.
2. Clipboard on Termux: `try { Bun.spawn(["termux-clipboard-get"]) } catch (e) { if (e.code === "ENOENT") fail("Clipboard needs Termux:API: run `pkg install termux-api` and install the Termux:API app") }`. Also handle a non-zero exit code (app installed but not granted/started), which this container could not exercise.
3. Detect Termux with `process.env.PREFIX?.includes("com.termux")` (set in this image) rather than `process.platform` (verify what Bun reports on device; not checked here).
4. Real-device smoke test before the first release: `nguirim -v` + one transfer over LAN from a phone.

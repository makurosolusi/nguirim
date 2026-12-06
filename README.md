# nguirim

Send files, folders, text, the clipboard or piped output to another computer with a short three-word code. Transfers are end-to-end encrypted; they go direct over the LAN when possible and through a relay otherwise.

```
$ nguirim send report.pdf
Code: sapi-kuda-kerbau
On the other device run: nguirim sapi-kuda-kerbau
```

```
$ nguirim sapi-kuda-kerbau
Saved report.pdf
```

## Install

macOS, Linux and Termux (Android):

```sh
curl -fsSL https://github.com/makurosolusi/nguirim/releases/latest/download/install.sh | sh
```

The script installs `nguirim` to `~/.local/bin` (Termux: `$PREFIX/bin`). Set `NGUIRIM_INSTALL_DIR` to change that. It always checks the SHA-256 of the download, and also the minisign signature when `minisign` is installed.

Windows: download `nguirim-windows-x64.exe` (or `-arm64.exe`) from the [latest release](https://github.com/makurosolusi/nguirim/releases/latest) and put it on your `PATH` as `nguirim.exe`.

## Usage

Send:

```sh
nguirim send report.pdf               # one file
nguirim send photos/ notes.txt        # folders and several items
nguirim send -t "meeting at 3"        # text
nguirim send -c                       # the clipboard
echo hello | nguirim send             # piped input, sent as text
```

Receive on the other device (any case; spaces instead of dashes work too):

```sh
nguirim sapi-kuda-kerbau              # files go to the current folder
nguirim sapi-kuda-kerbau -o ~/Downloads
nguirim sapi-kuda-kerbau > out.txt    # text goes to stdout
nguirim sapi-kuda-kerbau -c           # text goes to the clipboard
```

| Option                             | Meaning                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `-o <dir>`                         | Save received files in `<dir>` (created if missing). Default: current folder.          |
| `-c`                               | Send: send the clipboard. Receive: copy received text to the clipboard.                |
| `-t`                               | Send the words after it (or stdin) as text. Text that starts with `-` goes after `--`. |
| `--ask`                            | Ask `Receive <name> (<size>)? [Y/n]` before receiving. Default: accept without asking. |
| `--force`                          | Overwrite same-named files instead of renaming; existing folders are merged.           |
| `-q`, `--quiet`                    | Print only errors and the code.                                                        |
| `-s`, `--server <url>`             | Use another relay.                                                                     |
| `-h`, `--help` / `-v`, `--version` | Show help / version.                                                                   |

- A received name that already exists is kept: `report.pdf` becomes `report (1).pdf`, a folder `photos` becomes `photos (1)`.
- Folders are sent as they are. Symlinks and special files are refused. Only the executable bit is kept; other permissions and owners are not.
- The limit is 2 GiB per transfer.
- Received text printed to a terminal has control characters removed; redirected output is written unchanged.
- Code from the sender: it is valid for 10 minutes until the receiver joins, and works once.

### Use in the browser

Open `/app/` on the relay (for the default relay: https://nguirim.malikkurosaki.com/app/). No install, no login.

- **Send:** drop or pick files and folders, or paste or type text. The page shows the code, a link and a QR code. Keep the tab open until the transfer ends.
- **Receive:** open the link, or type the code, then tap **Receive**. For files, tap **Save** on the offer. Text needs one tap and shows on the page with a Copy button. Opening a link joins nothing until you tap **Receive**.
- It works with the CLI in both directions.
- No LAN path in the browser: transfers go through the relay.
- Chromium browsers save straight to disk. Other browsers download through a service worker. Without one, the file is built in memory, and offers over 200 MB are refused with "use Chrome or the CLI". Several files or a folder arrive as a `.zip`.
- Needs Safari 17.4, Chrome 116 or Firefox 124 or newer. Firefox and Safari are tested by hand only; automated tests run in Chrome.

### Relay server

Order of precedence: `-s`, the `NGUIRIM_SERVER` environment variable, the config file, then the default `https://nguirim.malikkurosaki.com`.

Config file (optional), `~/.config/nguirim/config.json` (`$XDG_CONFIG_HOME/nguirim/config.json`; Windows: `%APPDATA%\nguirim\config.json`):

```json
{ "server": "https://relay.example.com" }
```

Let nguirim write it for you:

```sh
nguirim config -s https://relay.example.com   # check it is reachable, then save
nguirim config                                # show the server in effect and where it comes from
nguirim config --reset                        # back to the default
```

### Update

```sh
nguirim update
```

Downloads the newest release from GitHub Releases only (override with `NGUIRIM_RELEASE_BASE`), verifies the minisign signature of `SHA256SUMS` and the SHA-256 of the binary, and replaces the running binary. It never installs an older version.

### Exit codes

| Code | Meaning                                                                                                               |
| ---- | --------------------------------------------------------------------------------------------------------------------- |
| 0    | Success                                                                                                               |
| 1    | Failure: code unknown, expired or already used; upload too large; permission or disk error; relay refused the session |
| 2    | Usage error: bad arguments, unknown word in the code, missing file, missing clipboard tool                            |
| 3    | Wrong code (the transfer is cancelled)                                                                                |
| 4    | Data damaged or tampered with                                                                                         |
| 5    | The receiver declined (`--ask` answered no)                                                                           |
| 6    | Network problem or timeout; relay busy or rate limiting                                                               |
| 7    | Received archive was unsafe and was not extracted                                                                     |
| 130  | Stopped with Ctrl-C                                                                                                   |

## Self-hosting the relay

The relay is one binary and keeps everything in memory. Download `nguirim-server-linux-x64` (or `-arm64`; `nguirim-server-darwin-arm64` for macOS, `nguirim-server-android-arm64`/`-x64` for Android/Termux) from a release. Files are `.xz` or `.gz` compressed:

```sh
xz -dc nguirim-server-linux-x64.xz > nguirim-server
chmod +x nguirim-server
PORT=8080 ./nguirim-server
```

Then point clients at it: `nguirim -s http://host:8080 send file` or `export NGUIRIM_SERVER=http://host:8080`. Check it with `curl http://host:8080/healthz`.

All settings are optional environment variables:

| Variable                    | Default              | Meaning                                                                                             |
| --------------------------- | -------------------- | --------------------------------------------------------------------------------------------------- |
| `PORT`                      | `8080`               | Listen port                                                                                         |
| `HOST`                      | `0.0.0.0`            | Listen address                                                                                      |
| `PAIRING_TTL_S`             | `600`                | Seconds a code stays valid until the receiver joins                                                 |
| `ROOM_IDLE_TTL_S`           | `120`                | Seconds before an idle room (no requests, no open WebSocket) is dropped                             |
| `MAILBOX_POLL_S`            | `25`                 | Long-poll length. Keep it below the fixed 30 s connection idle timeout                              |
| `MAX_TRANSFER_BYTES`        | `2147483648`         | Largest transfer the HTTP fallback accepts. Clients stop at 2 GiB, so raising it has no effect      |
| `ROOM_BUFFER_CHUNKS`        | `4`                  | 4 MiB chunks buffered per room in the HTTP fallback                                                 |
| `RELAY_BUFFER_BUDGET_BYTES` | `268435456`          | Total memory for relay buffers across all rooms (256 MiB)                                           |
| `RATE_CREATE_PER_MIN`       | `60`                 | Room creations per minute per IP (IPv6: per /64)                                                    |
| `RATE_JOIN_PER_MIN`         | `120`                | Joins per minute per IP (IPv6: per /64)                                                             |
| `TRUST_CF_HEADER`           | off                  | `1` trusts `CF-Connecting-IP` from any peer, not only loopback                                      |
| `ALLOWED_ORIGINS`           | empty                | Comma-separated extra browser origins allowed on `/v1` (same-origin and no-Origin always pass)      |
| `STATS_FILE`                | `nguirim-stats.json` | JSON file for the aggregate stats counters (see `GET /v1/stats`); no IPs, codes or names are stored |

Behind a Cloudflare Tunnel, run `cloudflared` on the same host: the relay trusts `CF-Connecting-IP` when the connection comes from loopback, so rate limits apply per visitor. If the proxy is on another host, set `TRUST_CF_HEADER=1` and make sure only the proxy can reach the relay. WebSocket and long-polling must be allowed through the proxy.

**Cloudflare settings.** If the relay is behind Cloudflare, turn off **Rocket Loader**, **Email Obfuscation**, **Zaraz** and **Auto Minify**. They inject scripts or rewrite pages, and the strict Content-Security-Policy on `/app/` blocks that, so the web client breaks. Keep WebSockets enabled.

The relay sees only ciphertext and the three-word room name. See [docs/protocol.md](docs/protocol.md) for the wire format.

## Security

- The code is the secret. Both sides run [CPace](https://datatracker.ietf.org/doc/draft-irtf-cfrg-cpace/) (ristretto255, SHA-512) on it, then confirm they derived the same key. Data is encrypted with AES-256-GCM in 64 KiB records. The relay, and anyone on the network, sees only ciphertext.
- A code is three common Indonesian animal names from a 183-word list: the first word names the room on the relay (so a relay holds at most 183 open rooms), the other two are the password (183² ≈ 33,500 combinations, about 15 bits). That is weak on its own, so a code allows exactly one guess: a wrong guess cancels the transfer and deletes the room, and a second join is refused. The sender sees "Someone tried a wrong code" and has to send again.
- Share the code over a channel you trust. Anyone who gets it first can receive the file.
- On the LAN the sender listens on a random TCP port, and the receiver proves it knows the key before any data flows. Your OS firewall may ask whether to allow `nguirim`; allow it for the fastest path. If you decline, the transfer goes through the relay.
- The web client is only as trustworthy as the JavaScript the relay serves: a malicious relay could serve code that reads your files or code. The CLI is a signed binary; use it if you don't want to trust the relay's page, or self-host the relay.
- Releases are signed with minisign; the public key is in [keys/nguirim.pub](keys/nguirim.pub).

## Build from source

Needs [Bun](https://bun.sh).

```sh
bun install
bun run test
bun run build:binary          # binaries for this machine into dist/
bun run build:binary:all      # all platforms, packaged (.gz/.xz) with dist/SHA256SUMS; needs xz
bun run build:binary:<os>-<arch>   # one target, packaged; leaves other targets in dist/ alone
```

Per-target scripts: `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, `android-arm64`, `android-x64`, `windows-x64`, `windows-arm64`. A target also builds the server when one exists for it (linux, android, darwin-arm64). Needs xz. Add `--raw` to any build script (`bun run build:binary:linux-x64 --raw`) to keep plain executables in `dist/` instead of `.gz`/`.xz`; `SHA256SUMS` is still written.

### Run from source

```sh
bun run build:web   # once, for the landing page
bun run start       # relay on http://localhost:8080
bun run dev         # builds the landing page, then restarts the relay on server edits
NGUIRIM_SERVER=http://localhost:8080 bun run cli send note.txt   # CLI; any arguments are forwarded
```

Releasing: pushing a `v*` tag builds a draft release. The tag must equal the version in `packages/cli/package.json`. Sign `SHA256SUMS` on your own machine, upload `SHA256SUMS.minisig`, then publish:

```sh
bun scripts/sign-release.ts <dir with SHA256SUMS>   # key: $NGUIRIM_SIGN_KEY or ~/.minisign/nguirim.key
```

## Troubleshooting

- **"Install wl-clipboard or xclip ... to use the clipboard"** (Linux): install `wl-clipboard` (Wayland) or `xclip` or `xsel` (X11), for example `sudo apt install wl-clipboard`. macOS uses `pbcopy`/`pbpaste`; Windows uses PowerShell.
- **"Install Termux:API ..."**: run `pkg install termux-api` and install the Termux:API app.
- **"Could not read the clipboard — is a display session running?"**: the clipboard tool found no display (for example over SSH).
- **Transfer is slower than the LAN should be**: it probably went through the relay. The sender ends with `Sent ... via LAN` or `via relay`. Check the firewall prompt above and that both devices are on the same network (guest Wi-Fi often isolates devices).
- **`NGUIRIM_TRANSPORT`**: `lan`, `ws` or `http` forces one transport on both sides, with no fallback; `relay` skips the LAN but keeps WebSocket then HTTP. Use it to find out which path fails.
- **`NGUIRIM_DEBUG=1`**: prints the stack trace after an error.
- **`nguirim: Unexpected error`**: run again with `NGUIRIM_DEBUG=1` and include the output in a bug report.

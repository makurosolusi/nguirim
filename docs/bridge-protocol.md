# Bridge protocol

The desktop app talks to the CLI through `nguirim-cli [-s <relay>] bridge`. Types live in
`packages/core/src/session/bridge.types.ts` (`BridgeCommand`, `BridgeEvent`, `PlanItem`,
`BRIDGE_PROTOCOL_VERSION`). The wire protocol with the relay is unchanged.

## Transport and lifetime

- Rust spawns the CLI as a sidecar; the webview has no shell permission.
- UTF-8 JSON, one object per line. stdin lines are capped at 8 MiB (longer: fatal `BAD_COMMAND`).
- stdout carries events only. stderr carries logs without paths, names or text.
- One transfer per process. `plan` and `probe` are one-shot.
- Exit codes: `0` after `done`, `1` after a fatal `error`, `2` on protocol violation (a stdin line over
  8 MiB, or a second `send`/`receive`/`plan`/`probe` while one is running; both emit a fatal `BAD_COMMAND`).
  Malformed JSON, invalid fields, an unknown `t` or `accept`/`decline` before an offer give a non-fatal
  `BAD_COMMAND` and the bridge keeps running.
- stdin EOF is treated as `cancel`. Rust kills the process if it has not exited 3 s after `cancel`.

## Versioning

The first line is always `{"t":"ready","v":1,"version":"<cli version>"}`. The UI refuses
`v !== BRIDGE_PROTOCOL_VERSION` with "Reinstall nguirim". Additive fields keep `v: 1`; unknown fields
are ignored; an unknown `t` gives a non-fatal `error` with `BAD_COMMAND`.

## Commands (stdin)

| Command                                                | Meaning                                                                                                                                  |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `{"t":"send","paths":[abs…],"offline":bool}`           | Send files or folders (absolute paths); same offer as `send.command.ts`                                                                  |
| `{"t":"send","text":"…","offline":bool}`               | Send text, at most 1 MiB UTF-8                                                                                                           |
| `{"t":"receive","code":"…","dest":abs,"offline":bool}` | Receive; nothing is written before `accept`                                                                                              |
| `{"t":"accept"}` / `{"t":"decline"}`                   | Only after `offer`; earlier gives non-fatal `BAD_COMMAND`; a second answer is ignored                                                    |
| `{"t":"cancel"}`                                       | Allowed at any time                                                                                                                      |
| `{"t":"plan","paths":[…]}`                             | One-shot sizes for a file list                                                                                                           |
| `{"t":"probe"}`                                        | One-shot: UDP bind on the offline port, multicast query, TCP listen for 1 s (triggers the macOS Local Network / Windows firewall prompt) |

## Events (stdout)

| Event   | Shape                                                                                   |
| ------- | --------------------------------------------------------------------------------------- |
| `ready` | `{v, version}` (see Versioning)                                                         |
| `plan`  | `{items:[{path,name,kind:"file"\|"dir",bytes,fileCount}], bytes, fileCount}`            |
| `code`  | `{code, offline}`                                                                       |
| `event` | `{e: TransferEvent}` as core emits it; `progress` throttled to 10/s plus a final one    |
| `offer` | `{offer: OfferInfo}`; the name passes through `stripControl`                            |
| `lan`   | `{status:"unreachable"}`                                                                |
| `mode`  | `{offline:true}`                                                                        |
| `done`  | `{via?, items?: abs paths, text?: string (≤ 1 MiB), declined?: true, cancelled?: true}` |
| `probe` | `{multicast:"ok"\|"blocked"\|"error", listen:"ok"\|"error", detail?}`                   |
| `error` | `{code, message, fatal}`                                                                |

## Behavior notes

- `cancel` (or stdin EOF) ends a running transfer with `done {cancelled:true}` and exit `0`.
- A receiver that declines gets `done {declined:true}` (exit `0`); the sender sees fatal `REJECTED`.
- `lan {status:"unreachable"}` is emitted on the receiver when the sender offered LAN addresses and none answered.
- `progress` is throttled to one event per 100 ms; the final one (`bytes === total`) always passes.
- `probe` uses the offline discovery port and group (`OFFLINE_PORT`, `OFFLINE_GROUP` in `@nguirim/shared`).

## Offline transfers (beta)

`offline` mirrors the desktop Settings toggle "Offline transfers on the local network (Beta)" (default off).
The rendezvous itself is `docs/protocol.md` §11.

- `offline: false` (or absent): exactly the relay behaviour; no internet means a fatal `NETWORK` error.
- Sender `offline: true`: tries the relay first; if that fails with `NETWORK` (or the relay does not answer within
  4 s, `OFFLINE_RELAY_TIMEOUT_MS`) it listens on the local
  network instead and emits `code {offline:true}` followed by `mode {offline:true}`. Relay codes still
  come with `code {offline:false}`. Data then goes over LAN (`done.via` is `lan`).
- Receiver `offline: true`: looks for the sender on the local network first (about 1.5 s). If found and
  paired it emits `mode {offline:true}` before `offer`. If nobody answers, or no candidate pairs within
  10 s (unreachable, junk, or wrong code), it still tries the relay, bounded to 4 s. If the relay fails
  too, an offline `WRONG_CODE` is reported in preference to the relay's error.
- Offline errors: sender `WRONG_CODE` after 3 wrong attempts ("Someone tried wrong codes — start again."),
  receiver `WRONG_CODE` after 3 ("… ask for a new code."), receiver `NETWORK` "Couldn't find the sender on
  this network.".

## Error codes

`error.code` is a `TransferErrorCode` (shared `ErrorCode` plus `NETWORK`, as raised by `TransferError`
or `CliError`) or `BAD_COMMAND` for protocol misuse. `message` comes from `describeError`. `fatal: true`
is followed by exit code `1` (or `2` for a protocol violation).

## Receive behavior

Receive mirrors `receive.command.ts`: free-space check, then decline if too small. Files are extracted
into a temporary folder so cancel leaves no partial files. Text over 1 MiB is saved as `text.txt` in
`dest` with auto-rename. `done.items` are absolute paths of the final names.

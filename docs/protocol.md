# nguirim protocol v1

Wire contract between the CLI and the relay. Paths are under `/v1`. Binary fields in JSON are standard base64. Integers in binary formats are big-endian. Constants live in `packages/shared/src/protocol.constants.ts`.

## 1. Code

`np-w2-w3`, for example `sapi-kuda-kerbau`.

| Part             | Source                                         | Use                           |
| ---------------- | ---------------------------------------------- | ----------------------------- |
| `np` (nameplate) | Relay picks a free word from the 183-word list | Room name in URLs; part of CI |
| `w2-w3`          | Sender picks two words uniformly at random     | CPace password (PRS)          |

Input is trimmed and lowercased, then split on whitespace, `.`, `_`, `-`, U+2010..U+2015 and U+2212. It must give exactly three words. A word not in the list is replaced only if exactly one list word is within one edit (insert, delete, substitute); otherwise the CLI stops before contacting the relay. The relay matches nameplates case-insensitively.

## 2. CPace

draft-irtf-cfrg-cpace-21, ristretto255 with SHA-512. The sender is the initiator, the receiver the responder.

| Parameter      | Value                                                              |
| -------------- | ------------------------------------------------------------------ |
| PRS            | UTF-8 of `w2-w3`                                                   |
| CI             | `lv_cat("nguirim-v1", np)` (UTF-8, LEB128 length prefixes)         |
| sid            | 16 random bytes, chosen by the sender, sent in the sender's `pake` |
| ADa (sender)   | `nguirim-v1/s`                                                     |
| ADb (receiver) | `nguirim-v1/r`                                                     |
| DSI / DSI_ISK  | `CPaceRistretto255` / `CPaceRistretto255_ISK`                      |
| Generator      | RFC 9496 element derivation of `SHA-512(generator_string)`         |
| Scalar         | 32 random bytes, bits 252 and up cleared; zero rejected            |
| Transcript     | `transcript_ir`: `lv_cat(Ya, ADa) ‖ lv_cat(Yb, ADb)`               |
| ISK            | `SHA-512(lv_cat(DSI_ISK, sid, K) ‖ transcript)`, 64 bytes          |

Ya and Yb are the 32-byte encoded points of sender and receiver. A peer point that is not 32 bytes, does not decode, or gives the identity K aborts the session as `WRONG_CODE`. `ADa` and `ADb` are constants and are not sent.

## 3. Key schedule

`HKDF-SHA256(ikm = ISK, salt = sid, info = label, 32 bytes)`.

| Label                  | Use                                                |
| ---------------------- | -------------------------------------------------- |
| `nguirim/v1/confirm/s` | Sender key-confirmation HMAC key                   |
| `nguirim/v1/confirm/r` | Receiver key-confirmation HMAC key                 |
| `nguirim/v1/mbox/s2r`  | AES-256-GCM key, sealed messages sender → receiver |
| `nguirim/v1/mbox/r2s`  | AES-256-GCM key, sealed messages receiver → sender |
| `nguirim/v1/lan`       | `kLan`, LAN handshake HMAC key                     |

The data key is separate: `HKDF-SHA256(ISK, salt = header salt, info = "nguirim/v1/data/s2r")` (section 6).

Confirmation MAC (both sides): `HMAC-SHA256(confirm key, Ya ‖ Yb)`, 32 bytes. Each side checks the other's MAC in constant time.

## 4. Mailbox messages

Each side posts JSON objects to its own queue; it reads the peer's queue.

Plain messages:

| `t`       | Fields                                 | Meaning                                                                        |
| --------- | -------------------------------------- | ------------------------------------------------------------------------------ |
| `pake`    | `sid?` (sender only, 16 B), `y` (32 B) | CPace message                                                                  |
| `confirm` | `mac` (32 B)                           | Key confirmation                                                               |
| `abort`   | `code`                                 | Ends the session. Honoured only before confirmation; afterwards it is ignored. |
| `sealed`  | `seq` (integer), `ct`                  | Encrypted control message                                                      |

Sealed messages: `ct = AES-256-GCM(key, nonce, aad, JSON) ‖ tag(16)`. Key by direction (`mbox/s2r`, `mbox/r2s`). Nonce is `00 00 00 00 ‖ u64(seq)`. AAD is `nguirim/v1/mbox`. `seq` starts at 0 per direction and must increase by exactly 1; a repeat, gap or bad tag is `INTEGRITY`. Any plain message other than `abort` after confirmation is `INTEGRITY`.

| `t` (inside `ct`)   | Fields                                                                               | From                                              |
| ------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `offer`             | `kind` (`files`\|`text`), `name`, `fileCount`, `bytes`, optional `size`, `wireBytes` | Sender                                            |
| `lan-hints`         | `addrs`: `[{host, port}]` (at most 32)                                               | Sender                                            |
| `accept` / `reject` | none                                                                                 | Receiver                                          |
| `transport`         | `via`: `lan`\|`ws`\|`http`                                                           | Receiver (sender may answer `http`, section 7.2)  |
| `done`              | `ok`, `code?`                                                                        | Receiver (also a failed receiver before `accept`) |

`size` is the sum of the file sizes, shown to the user only; `bytes` still sets the stream length and the disk check. The receiver shows `bytes` when `size` is absent.

The receiver rejects an offer where `bytes` is not a non-negative integer up to 2 GiB or `wireBytes` is not the value from section 6.

## 5. Session flow

| #   | Who      | Action                                                                                                                                                                                                |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Sender   | `POST /v1/rooms`; post `pake{sid, y}`; print the code                                                                                                                                                 |
| 2   | Receiver | `POST /v1/rooms/:np/join`; read the sender's `pake`; post `pake{y}`, then `confirm`                                                                                                                   |
| 3   | Sender   | Read `pake` and `confirm`, verify. On failure: post plain `abort{WRONG_CODE}`, `DELETE` the room, exit 3. Otherwise post `confirm`.                                                                   |
| 4   | Receiver | Verify the sender's `confirm` (failure: same as 3). A vanished room here also counts as a wrong code.                                                                                                 |
| 5   | Sender   | Post sealed `offer`, start the LAN listener, post sealed `lan-hints`                                                                                                                                  |
| 6   | Receiver | Check `offer` and `lan-hints`. Post `accept`, or `reject` (declined with `--ask`), or `done{ok:false, code}` (for example not enough disk space). Dial LAN, else WS, else HTTP; post `transport{via}` |
| 7   | Both     | Data stream (section 6) over the chosen transport                                                                                                                                                     |
| 8   | Receiver | Verify the last record, post sealed `done{ok}`                                                                                                                                                        |
| 9   | Sender   | On `done`, `DELETE` the room                                                                                                                                                                          |

Waits: the sender waits up to 600 s (the pairing TTL) for `accept` and `transport`, and 60 s plus the streaming time for `done` after the last byte. Both sides keep a mailbox long-poll open until `done`, which keeps the room alive.

A second `join` gets 409 `ROOM_CLAIMED`. Together with step 3 this allows one guess per code.

## 6. Data stream

Payload: files are a ustar tar with PAX path records (regular files and directories only; mode 0644 or 0755); text is UTF-8. Stdin is spooled to a temporary file first so the size is known.

Header, 52 bytes:

| Offset | Size | Field                        |
| ------ | ---- | ---------------------------- |
| 0      | 4    | Magic `NGRM`                 |
| 4      | 1    | Version, `1`                 |
| 5      | 3    | Reserved, zero               |
| 8      | 4    | `recordSize`, `65536`        |
| 12     | 8    | `totalPlain`, payload length |
| 20     | 32   | Random salt                  |

Records follow the header. Record `i` is up to 65536 plaintext bytes (only the last may be shorter) followed by the 16-byte GCM tag.

| Item          | Value                                                                   |
| ------------- | ----------------------------------------------------------------------- |
| Key           | `HKDF-SHA256(ISK, salt, "nguirim/v1/data/s2r")`, salt from the header   |
| Cipher        | AES-256-GCM                                                             |
| Nonce         | `00 00 00 00 ‖ u64(i)`                                                  |
| AAD           | `SHA-256(header) ‖ u64(i) ‖ u8(last)`, `last` is 1 for the final record |
| Empty payload | One empty record (tag only) with `last = 1`                             |
| `wireBytes`   | `52 + totalPlain + 16 · max(1, ceil(totalPlain / 65536))`               |

The receiver fails with `INTEGRITY` on bad magic or version, non-zero reserved bytes, `recordSize ≠ 65536`, or `totalPlain ≠ offer.bytes`. Early end, trailing bytes, reordering or a bad tag is `INTEGRITY`. Files are written to a `.nguirim-tmp-*` folder in the destination and moved to their final names only after the last record verifies.

## 7. Transports

The receiver chooses. Nothing switches after the first data byte.

| Order | Transport                                  | `via`  |
| ----- | ------------------------------------------ | ------ |
| 1     | LAN direct (only if the sender sent hints) | `lan`  |
| 2     | WebSocket relay                            | `ws`   |
| 3     | HTTP chunk relay                           | `http` |

`NGUIRIM_TRANSPORT=lan`, `ws` or `http` forces one on both sides with no fallback; `relay` skips LAN.

### 7.1 LAN

The sender listens on a random TCP port on `::` (dual-stack; `0.0.0.0` if IPv6 is unavailable). Hints are all non-internal addresses except `fe80:` plus `127.0.0.1`. The receiver dials all hints in parallel (connect timeout 1500 ms, handshake timeout 2000 ms).

| Step | Direction | Bytes                                                    |
| ---- | --------- | -------------------------------------------------------- |
| 1    | S → R     | `Ns` (32 random)                                         |
| 2    | R → S     | `Nr` (32 random) ‖ `HMAC-SHA256(kLan, "r" ‖ Ns ‖ Nr)`    |
| 3    | S → R     | `HMAC-SHA256(kLan, "s" ‖ Nr ‖ Ns)`                       |
| 4    | R → S     | `0x01` on the one socket it keeps; the others are closed |

After step 4 the sender writes the wire bytes (section 6) raw on that socket and closes it; the receiver reads exactly `wireBytes`. The sender drops sockets that fail the check, accepts at most 32 pending sockets, and closes the listener after the first select. A data socket idle for 30 s is destroyed. There is no resume on LAN: a failure is `NETWORK` (exit 6).

### 7.2 WebSocket relay

`GET /v1/rooms/:np/ws` (`http` becomes `ws`, `https` becomes `wss`). The token goes in `Authorization: Bearer <token>`, or, for browsers that cannot set headers, in `Sec-WebSocket-Protocol: nguirim.v1, bearer.<token>`. The `Authorization` header wins when both are present. If any subprotocol is offered, `nguirim.v1` must be among them, otherwise the upgrade is refused with 400 `BAD_REQUEST`. The 101 answers `Sec-WebSocket-Protocol: nguirim.v1` only when subprotocols were offered, and never echoes the token. A token in the query string is not accepted. The `Origin` rule below applies to the upgrade.

| Frame      | Direction     | Format                                                                                                 |
| ---------- | ------------- | ------------------------------------------------------------------------------------------------------ |
| Data       | S → R, binary | `u64(offset) ‖ bytes` (up to 1 MiB of wire bytes)                                                      |
| Ack        | R → S, text   | `{"t":"ack","offset":n}` after each frame the consumer takes; `n` is the count of wire bytes delivered |
| Resume ack | R → S, text   | `{"t":"ack","offset":n,"resume":true}`: resend everything from `n`                                     |

- The sender holds at most 8 MiB of unacked ciphertext. It never re-encrypts: after its own reconnect it resends the whole unacked buffer; on a resume ack it resends the buffered frames that end after `offset`.
- The receiver sends a resume ack after its own reconnect and when a frame arrives with `offset` above what it has (a gap). It drops frames until the rewind arrives. A frame wholly below what it has is a duplicate and is acked again. A frame past `wireBytes` is `INTEGRITY`.
- Reconnect: up to 5 attempts with delays 0.5, 1, 2, 4, 8 s. Close code 4410 (room closed) is final. No progress for 120 s is `NETWORK`.
- If the sender cannot open its WebSocket before the first byte, it posts sealed `transport{via:"http"}`. The receiver waits up to 120 s for the first byte or that message.
- Relay behaviour: forwards frames between the two sockets. A new socket for the same side replaces the old one (close 4409). Frames for an absent peer are queued, up to 16 MiB per side and within the global relay budget. If the peer's buffered data would exceed 16 MiB, or the queue is full, the relay closes the sender's socket with 4429. Closing the room closes sockets with 4410. The relay pings idle sockets and drops silent ones after 60 s.
- The sender closes with 1000 once everything is acked.

### 7.3 HTTP chunk relay

Chunk `i` holds wire bytes `[i · 4 MiB, (i+1) · 4 MiB)`; the last is shorter. The receiver computes the last index as `ceil(wireBytes / 4 MiB) - 1` and checks the running size after each chunk.

| Request                                             | Who      | Answer                                                                                                    |
| --------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| `PUT /v1/rooms/:np/chunks/:i`, raw body up to 4 MiB | Sender   | 201 stored; 200 already stored; 429 `BUFFER_FULL` + `Retry-After`; 413 `TOO_LARGE`                        |
| `GET /v1/rooms/:np/chunks/:i`                       | Receiver | 200 `application/octet-stream`; 202 + `Retry-After: 1` not uploaded yet; 410 `ROOM_EXPIRED` already freed |

A `GET` of chunk `i` frees every chunk below `i`. The relay holds at most `ROOM_BUFFER_CHUNKS` chunks per room. Re-sending a chunk is safe. Clients wait out 429 and 202 using `Retry-After` (capped at 30 s) and give up after 120 s; a 202 is polled again after 200 ms, doubling. Network errors and 5xx are retried 5 times.

## 8. Endpoints

All `/v1` responses carry `Cache-Control: no-store`. Errors are `{"error": "<CODE>", "message": "<sentence>"}`. A `/v1` request (and WebSocket upgrade) carrying an `Origin` header is refused with 403 `FORBIDDEN_ORIGIN` unless the origin equals the relay's own (scheme and host from `X-Forwarded-Proto` / `X-Forwarded-Host` / `Host`) or is listed in `ALLOWED_ORIGINS`; `Origin: null` is refused. Clients that are not browsers send no `Origin` and are unaffected. No CORS headers are sent. "Bearer" means `Authorization: Bearer <token>` from `create` (sender) or `join` (receiver).

| Endpoint                            | Auth                         | Success                                                                                                      | Errors                                                                                          |
| ----------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `POST /v1/rooms`                    | rate limit                   | 201 `{nameplate, token, expiresAt}`                                                                          | 429 `RATE_LIMITED`, 503 `ROOMS_FULL`                                                            |
| `POST /v1/rooms/:np/join`           | rate limit                   | 200 `{token}`                                                                                                | 404 `ROOM_NOT_FOUND`, 409 `ROOM_CLAIMED`, 410 `ROOM_EXPIRED`, 429                               |
| `DELETE /v1/rooms/:np`              | Bearer, either               | 204; optional sender report, see below                                                                       | 401, 404, 410                                                                                   |
| `POST /v1/rooms/:np/mailbox`        | Bearer, either               | 204; body is a JSON object, up to 64 KiB                                                                     | 400 `BAD_REQUEST`, 413 `TOO_LARGE` (body too big, or 64 messages from this side already queued) |
| `GET /v1/rooms/:np/mailbox?after=n` | Bearer, either               | 200 `{messages:[{i, msg}]}` (peer's messages with `i > n`, `i` from 1); 204 after `MAILBOX_POLL_S` with none | 404 `ROOM_NOT_FOUND` if the room was closed                                                     |
| `PUT /v1/rooms/:np/chunks/:i`       | Bearer, sender               | 201 or 200                                                                                                   | 401 (receiver), 413, 429                                                                        |
| `GET /v1/rooms/:np/chunks/:i`       | Bearer, receiver             | 200 or 202                                                                                                   | 401 (sender), 410                                                                               |
| `GET /v1/rooms/:np/ws`              | Bearer header or subprotocol | 101, WebSocket pipe                                                                                          | 400, 401, 404, 410                                                                              |
| `GET /v1/stats`                     | none                         | 200 aggregate counters, `Cache-Control: public, max-age=15`                                                  |                                                                                                 |
| `GET /healthz`                      | none                         | 200 `{"ok":true}`                                                                                            |                                                                                                 |
| `GET /*`                            | none                         | Landing page; web pages: see below                                                                           | 404 `{"error":"BAD_REQUEST","message":"Nothing here."}`                                         |

Web pages (`GET /*`): `/app` answers 308 to `/app/` (query kept) and the web app lives under `/app/`. `/app/dl/*` is always 404 (it exists only inside the Service Worker). `/app/` responses carry a strict `Content-Security-Policy` and `Cross-Origin-Opener-Policy: same-origin`; every page carries `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. Hashed `assets/*` are `public, max-age=31536000, immutable`; HTML and `sw.js` are `no-cache`.

Rooms:

- A room is created with sender token only. The first `join` gets the receiver token.
- Unjoined rooms expire `PAIRING_TTL_S` (600 s) after creation. A room with no WebSocket open expires `ROOM_IDLE_TTL_S` (120 s) after its last authenticated request or WebSocket message. Expired rooms are removed within 10 s, and any request for one gets 410.
- Rate limits are a token bucket per client IP (IPv6 per /64): `RATE_CREATE_PER_MIN` (60) and `RATE_JOIN_PER_MIN` (120). A refusal carries `Retry-After`. The client IP is the TCP peer, or `CF-Connecting-IP` if it is a valid IP and the peer is loopback (or `TRUST_CF_HEADER=1`).
- Request bodies over 4 MiB + 1 MiB are refused by the server.

Stats (aggregate only; no IP, user agent, code or file name is stored):

- `DELETE /v1/rooms/:np` may carry a JSON report from the **sender**: `{"ok":true,"kind":"files"|"text","via":"lan"|"ws"|"http","bytes":<int>,"durationMs":<int>}` or `{"ok":false}`. `bytes` is the plaintext size (at most 1 TiB), `durationMs` at most 7 days. It is read once per room; an invalid body, a receiver's body or a second report is ignored, and the answer is 204 either way. A body-less delete of a joined room counts as a completed transfer of unknown kind (old clients).
- Relay bytes are counted by the server as it forwards WebSocket frames and HTTP chunks. Bytes over a LAN never touch the relay, so they are **client-reported** (`via:"lan"`).
- `GET /v1/stats` returns `{since, uptimeSec, visitors{total,today}, pageViews{total,today}, transfers{total,today,files,text,failed}, transport{lan,ws,http}, bytes{total,today,lan,relay}, speed{avgBps,maxBps}, wrongCodesBlocked, activeRooms}`. Days roll over at UTC midnight. Visitors are unique per day by a salted hash that is never stored; "total" is the sum of daily uniques. Counters persist to `STATS_FILE`, flushed every 30 s and on SIGINT/SIGTERM.

## 9. Errors and exit codes

| Code               | HTTP | Exit | Raised when                                                        |
| ------------------ | ---- | ---- | ------------------------------------------------------------------ |
| `BAD_REQUEST`      | 400  | 2    | Bad request or CLI usage                                           |
| `UNAUTHORIZED`     | 401  | 1    | Missing, wrong or wrong-side token                                 |
| `ROOM_NOT_FOUND`   | 404  | 1    | No such room, or room closed                                       |
| `ROOM_EXPIRED`     | 410  | 1    | Room expired; chunk already freed                                  |
| `ROOM_CLAIMED`     | 409  | 1    | Second join                                                        |
| `TOO_LARGE`        | 413  | 1    | Over a size limit; also not enough free disk space on the receiver |
| `RATE_LIMITED`     | 429  | 6    | Rate limit hit                                                     |
| `BUFFER_FULL`      | 429  | 6    | Relay buffer full for too long                                     |
| `ROOMS_FULL`       | 503  | 6    | No free nameplate                                                  |
| `FORBIDDEN_ORIGIN` | 403  | 1    | Browser `Origin` that is not the relay's own or allowed            |
| `WRONG_CODE`       | none | 3    | Failed PAKE or confirmation                                        |
| `INTEGRITY`        | none | 4    | Bad tag, header, sequence or length                                |
| `REJECTED`         | none | 5    | Receiver declined                                                  |
| `UNSAFE_ARCHIVE`   | none | 7    | Received archive broke the path rules                              |
| `INTERNAL`         | 500  | 1    | Unexpected failure                                                 |
| network or timeout | none | 6    | Connection failure, stall, LAN failure                             |
| interrupted        | none | 130  | Ctrl-C                                                             |

A receiver that fails after the offer sends sealed `done{ok:false, code}`; the sender exits with that code. Ctrl-C before answering sends `done{ok:false, code:"REJECTED"}`. Exit 0 is success.

## 10. Limits

| Limit                                          | Value                                                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| Transfer size                                  | 2 GiB (client constant; relay `MAX_TRANSFER_BYTES` can only lower it for the HTTP path) |
| Record size                                    | 64 KiB                                                                                  |
| Mailbox message                                | 64 KiB; 64 queued per side                                                              |
| HTTP chunk                                     | 4 MiB; 4 buffered per room; 256 MiB relay-wide                                          |
| WebSocket frame / unacked window / relay queue | 1 MiB / 8 MiB / 16 MiB                                                                  |
| Pairing TTL / room idle TTL                    | 600 s / 120 s                                                                           |
| Mailbox long-poll / server idle timeout        | 25 s / 30 s                                                                             |
| Client request timeout                         | 60 s                                                                                    |
| LAN connect / handshake / data idle            | 1500 ms / 2000 ms / 30 s                                                                |
| Rate limits                                    | 60 creates and 120 joins per minute per IP                                              |
| Extraction                                     | 100000 entries; paths up to 4096 bytes, segments up to 255 bytes                        |

## 11. Offline rendezvous (desktop, beta)

Used only by the desktop bridge with Settings "Offline transfers on the local network (Beta)" on (`offline:true`). It replaces the relay room; PAKE, sealed messages and the data stream are unchanged, and data always goes over LAN (section 7.1), so `via` is `lan`. Code: `packages/cli/src/offline/`.

Discovery (UDP, `node:dgram` with `reuseAddr`, JSON datagrams, at most 512 bytes; larger, non-JSON or foreign `p` packets are ignored):

| Who      | Packet                                                  | Sent to                                                                                                  |
| -------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Receiver | `{"p":"nguirim-v1","t":"query","np":"<word1>"}`         | `239.255.77.77:45678` on each non-internal IPv4 interface, and `255.255.255.255:45678`, at 0/500/1000 ms |
| Sender   | `{"p":"nguirim-v1","t":"here","np":"<word1>","port":n}` | Unicast to the query's source, only when `np` matches                                                    |

The sender binds port 45678 (shared) and joins the group on each non-internal IPv4 interface (loopback when there is none). The receiver collects answers for 1500 ms; a candidate is the answer's source address plus `port`, deduped by `address:port` (multicast copies and the same host on several addresses). Before keeping its first word the sender queries it for 300 ms and picks another if someone answers (up to 5 tries).

Rendezvous (TCP):

- The sender listens on a random port. Each connection is a mailbox of its own: newline-delimited JSON of the plain messages of section 4, each line at most 64 KiB, at most 64 queued. A line that is not a well-formed message ends that connection (`WRONG_CODE` before the peer's `confirm`, `INTEGRITY` after).
- Each connection runs a fresh CPace (section 2) with the same code. At most 8 connections may be in PAKE at once; more are closed. A connection that has not finished PAKE within 5 s is closed and not counted.
- On the sender, a failed handshake counts toward a shared budget of 3: a confirm mismatch (the sender posts `abort{WRONG_CODE}`) or a malformed line before `confirm`. The slot is taken the moment the failure is detected, so parallel guesses cannot get more than 3 answers. On the third the sender closes the listener, discovery and every pending connection at once (that third guess gets no answer) and fails with `WRONG_CODE` ("Someone tried wrong codes — start again."). Unused codes expire after 600 s (`ROOM_EXPIRED`).
- The first confirmed session wins; the listener, discovery and other pending connections are closed.
- The receiver tries at most 8 candidates in turn: 5 s to connect, then 5 s for PAKE, and 10 s for all of them together. Only a handshake that got as far as the receiver's own `confirm` counts as a wrong code (from then on the peer could test one guess); junk, a malformed `pake`, silence or a closed connection before that just skips the candidate. 3 wrong codes end it with "Wrong code 3 times — ask for a new code."; no candidate that pairs is `NETWORK` "Couldn't find the sender on this network." The desktop bridge then still tries the relay (section 5), bounded to 4 s.

Spoofed answers: anyone on the network can answer a query with a `here` of its own. The receiver tries it, skips it when it does not pair, and falls back to the relay, so a spoofer can delay a receive by at most the 10 s deadline. A spoofer that runs a real PAKE gets one guess per attempt, capped at 3 per receive.

Accepted trade-off (beta, local network only): any host on the LAN can end a sender's offline code with 3 junk or wrong-code connections, or hold the 8 pending slots with silent connections until they time out. The sender then starts again with a new code. Guessing the code itself stays limited to 3 online attempts.

# Spike S2: relay limits through a Cloudflare quick tunnel

Setup: Elysia 1.4.32 on Bun 1.4.2, `idleTimeout: 30` (unless noted), `cloudflared` quick tunnel to localhost, client = Bun `fetch`/`WebSocket`
(`spikes/tunnel/`). The test machine's uplink is slow (about 0.35-0.6 MiB/s, roughly 3-5 Mbit/s), so every "through the tunnel"
throughput figure is **uplink-bound, not a Cloudflare ceiling**. Use the timing numbers to size timeouts, not to judge Cloudflare.

| # | Check | Through tunnel | Localhost baseline |
|---|---|---|---|
| a | PUT 4 MiB | 200, 8-11 s server-side (client 11-14 s) | 200, 2 ms |
| a | PUT 8 MiB (`maxRequestBodySize` = 8 MiB) | 200, 16.5 s | 200 |
| a | PUT 16 MiB (limit 8 MiB) | 413 after 12.5 s (body is uploaded before the reject reaches the client) | 413 in 7 ms |
| a | PUT 16 MiB, default limit 128 MiB | 200, 33.7 s | 200, 16 ms (64 MiB: 48 ms) |
| a | `request.body` read as a stream | Yes: first chunk at 0.4-5 ms, 800-3300 reads per 4-16 MiB body (about 4-5 KiB each), arrives incrementally while the client is still sending | 56-1000 reads |
| a | Bun `maxRequestBodySize` | Enforced from `Content-Length` with a clean 413; works behind the tunnel. No 100 MB Cloudflare cap hit at 16 MiB | same |
| b | 25 s long-poll GET (idleTimeout 30) | 200 after 25.7 s | n/a |
| b | 100 s long-poll, idleTimeout 30 | **502 at 33 s** (Bun closed the idle socket at 30 s, Cloudflare returned its 502 page) | n/a |
| b | 100 s long-poll, idleTimeout 120 | 200 after 101 s (Cloudflare itself does not cut at 100 s here) | n/a |
| c | WS binary frames 1 MiB and 4 MiB | Both work, no frame-size error; acks arrive | 1 MiB: 201 MiB/s; 4 MiB: 111 MiB/s (64 MiB) |
| c | WS throughput, 16 MiB, send-all-at-once | 1 MiB frames 0.38 MiB/s; 4 MiB frames 0.29 MiB/s (ack latency median 27-44 s: just the send queue) | |
| c | WS throughput, windowed (8 MiB unacked, per plan) | 1 MiB frames 0.59 MiB/s; 4 MiB frames 0.66 MiB/s (both uplink-bound) | 1 MiB: 740 MiB/s; 4 MiB: 160 MiB/s (64 MiB) |
| c | server -> client acks | JSON ack per frame delivered every time (16/16, 4/4) | same |
| d | WS idle 10 min, ping every 20 s | **Survived**, 30 pings sent, closed cleanly by client at 600 s (code 1000) | not run |
| e | `new WebSocket(url, { headers: { Authorization } })` | **Header arrives** at the Elysia server through the tunnel (`Bearer x` seen in the upgrade request) | same |
| f | `CF-Connecting-IP` | Present (client's public IP), also `X-Forwarded-For` (same value) and `CF-Ray` | absent |
| f | TCP peer seen by server | `::1` (loopback, IPv6) for HTTP via `server.requestIP` and for WS `ws.remoteAddress` | `::1` |
| g | HTTP upload 16 MiB as 4x4 MiB PUTs, sequential | 45 s = 0.35 MiB/s (64 MiB not run: would take about 3 min at this uplink) | 64 MiB: 150 ms (428 MiB/s) |
| g | HTTP download 64 MiB as 16x4 MiB GETs, sequential | 60.5 s = 1.06 MiB/s (downlink-bound) | 351 ms (182 MiB/s) |

## Recommendations

- **Chunk 4 MiB: keep.** It passed through the tunnel unchanged; 8 MiB also passes, 16 MiB passes without a server cap. A 4 MiB chunk took 8-14 s on a
  ~4 Mbit uplink, so the 60 s client request timeout holds down to roughly 0.07 MiB/s (about 0.6 Mbit). Slower links would time out; consider a 120 s PUT timeout or
  dropping to 1 MiB chunks after a timeout, but v1 does not need it.
- **Server reads the body incrementally.** Reading `request.body` as a stream works with `parse: "none"` in Elysia. The server can
  count bytes and enforce `MAX_TRANSFER_BYTES` while data arrives, not after buffering. Set `maxRequestBodySize` to a little over 4 MiB + overhead
  (e.g. 5 MiB) so oversize PUTs are rejected with 413 from `Content-Length`.
- **Long-poll 25 s with `idleTimeout` 30: keep.** Margin is 5 s. A hold longer than `idleTimeout` yields 502 through the tunnel, so
  `MAILBOX_POLL_S` must stay strictly below Bun `idleTimeout` (the plan's 25/30 is right). Cloudflare did not cut a 100 s request.
- **WS frames: keep 1 MiB.** 4 MiB frames also work but give no gain and larger head-of-line delay; the 8 MiB unacked window is fine.
  The server will see frames as one message each (no fragmentation issues observed up to 4 MiB).
- **WS ping 20 s: keep.** A 10 min idle socket survived with it. No-ping idle behaviour (Cloudflare's own idle limit) was not measured.
- **Header auth works:** `Authorization: Bearer ...` on the WS upgrade from Bun's client reaches the server. Browsers cannot set it, but nguirim's client is Bun.
- **Rate limiting by IP:** behind the tunnel the TCP peer is always loopback, so the limiter must key on `CF-Connecting-IP` when present, and only trust it
  when the request really came through the tunnel (e.g. a config flag `TRUST_CF=1`, otherwise anyone direct-connecting could spoof it). Without the flag, key on the peer address.
- Quick tunnels are for testing only (no SLA); the numbers above say nothing about a named tunnel or a Cloudflare-proxied domain.

Not measured: WS idle without pings; 64 MiB over the tunnel for upload and WS (uplink too slow, 16 MiB samples used and the localhost 64 MiB baseline given);
`maxRequestBodySize` exactly at the boundary (8 MiB body with 8 MiB limit passed; 8 MiB + 1 not tried).

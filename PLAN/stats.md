# Relay stats — spec (2026-12-06)

Owner order: capture total visitors, number of transfers, MB/GB sent and other useful figures, and show
them on the landing page so it is informative and attractive.

## Principles

- Aggregate counters only. **No IPs, user agents, codes, file names or per-transfer logs are stored.**
- No database, no new dependency: one JSON file, atomic writes.
- Light: one small endpoint, one small island on the landing page.
- Honest: counters that clients report (bytes over LAN) are labelled as client-reported in docs.

## What the server counts

| Metric | How |
|---|---|
| Page views (total, today) | `GET /` HTML responses; skip HEAD and obvious bots (`/bot|crawl|spider|preview|monitor/i` UA) |
| Unique visitors (total = sum of daily uniques, today) | in-memory set of `SHA-256(dailySalt ‖ ip ‖ ua)`; `dailySalt` random, never persisted, set cleared at day rollover |
| Transfers completed (total, today) and by kind (files / text) | sender report on room close (below); old CLIs without a report count as completed with unknown kind/bytes |
| Transfers by transport (lan / ws / http) | sender report |
| Bytes transferred (total, today; lan vs relay) | relay: bytes the server actually relayed (WS + HTTP chunks); lan: sender-reported |
| Failed transfers | rooms that expired after join without a completed report, or closed with `ok:false` |
| Wrong-code attempts blocked | plain mailbox `abort` with `WRONG_CODE` (visible to the server before confirm) |
| Active rooms now | live from the room store |
| Fastest / average speed | from reported `bytes` and `durationMs` (completed transfers only) |
| Since / uptime | first start timestamp (persisted) / process uptime |

Day boundary: UTC midnight.

## Sender report (CLI and future web client)

`DELETE /v1/rooms/:np` keeps working without a body. Optionally the **sender** sends JSON:
`{ "ok": true, "kind": "files"|"text", "via": "lan"|"ws"|"http", "bytes": <int>, "durationMs": <int> }`.
- Accepted once per room, only with the sender token; validated (ints ≥ 0, `bytes` ≤ 1 TiB, `durationMs` ≤ 7 days); invalid → ignored (204 anyway, never break the close).
- Content: plaintext size the sender already knows (`offer.bytes`). No names.

## Public endpoint

`GET /v1/stats` → 200, `Cache-Control: public, max-age=15`:
```json
{
  "since": "2026-12-06T07:36:00Z",
  "uptimeSec": 12345,
  "visitors": { "total": 120, "today": 9 },
  "pageViews": { "total": 410, "today": 31 },
  "transfers": { "total": 88, "today": 5, "files": 61, "text": 27, "failed": 3 },
  "transport": { "lan": 40, "ws": 45, "http": 3 },
  "bytes": { "total": 5368709120, "today": 104857600, "lan": 3221225472, "relay": 2147483648 },
  "speed": { "avgBps": 12500000, "maxBps": 98000000 },
  "wrongCodesBlocked": 2,
  "activeRooms": 1
}
```

## Persistence

`STATS_FILE` env (default `nguirim-stats.json` in the working directory). Load on start (corrupt →
rename to `.bad`, start fresh, log one warning). Flush every 30 s when dirty and on SIGINT/SIGTERM.
Atomic write (temp + rename).

## Landing page

New "Live" section (and a compact strip under the hero): animated count-up numbers —
files & texts sent, data moved (auto B/KB/MB/GB/TB), visitors, share via LAN (%), wrong-code guesses
blocked, uptime / "running since". "Today" sub-figures. Fetch `/v1/stats` on load, refresh every 30 s
while visible; respect reduced motion; if the fetch fails, hide the section (static page still fine).
Budget unchanged (JS ≤ 25 KB gz total).

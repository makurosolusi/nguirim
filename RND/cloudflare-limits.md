# R&D: Cloudflare limits for the nguirim relay

Date verified: 2026-12-06 (official Cloudflare docs, `dateModified` noted per source).

## Context

nguirim is a CLI that transfers files or messages between two PCs through one relay
server built with ElysiaJS (Bun):

- PC A: `./app send index.txt` prints a random code made of Indonesian animal names,
  e.g. `sapi-kuda-kerbau`.
- PC B: `./app sapi-kuda-kerbau` downloads it.
- Same LAN → transfer directly over the local network (preferred).
- Different networks → go through the relay, which sits behind Cloudflare (Tunnel / Zero Trust).
  The goal is to work within Cloudflare's limits, not to bypass any security control.

## Verified limits

| Limit | Value | Plan | Applies to Tunnel/Access? | Confidence |
|---|---|---|---|---|
| Max upload (request body) | 100 MB | Free, Pro | Tunnel: not documented | High (CDN), low (Tunnel) |
| Max upload | 200 MB | Business | same | High (CDN) |
| Max upload | up to 5 GB (self-serve) | Enterprise | same | Medium |
| Cacheable file size | 512 MB (5 GB Enterprise) | Free/Pro/Business | Not stated; irrelevant if uncached | High |
| Proxy read timeout | 125 s → error 524; configurable on Enterprise only | All | Not stated | High ("100 s" is outdated) |
| Proxy write timeout | 30 s → error 524; not configurable | All | Not stated | High (value) |
| Proxy idle timeout | 900 s → error 520; not configurable | All | Tunnel: shorter timeout wins | High |
| WebSocket | Supported | All plans | Tunnel: full support | High |
| WebSocket idle timeout | Exists, duration not documented; Cloudflare deploys can drop connections | Enterprise can customise | Not stated | Medium |
| Access service token | Headers `CF-Access-Client-Id` / `CF-Access-Client-Secret` | All with Access | Yes | High |
| Service token + WebSocket | Not documented | — | — | Low |
| CDN terms (old §2.8, retired 2023) | Free/Pro/Business: Cloudflare may limit "disproportionate" large-file/media delivery via CDN; use R2/Stream or Enterprise for bulk | Free/Pro/Business | Tunnel scope not stated | High (text), medium (applicability) |
| Gateway (WARP) HTTP file size | No hard cap | Gateway | Device side | Medium |

## Design decisions

1. **Baseline transport: chunked HTTP, ~10 MB per chunk.** Well under the 100 MB body limit
   and fast enough to finish each request far below the 125 s read timeout. Each chunk has an
   index and a hash; uploads are idempotent (re-sending an index overwrites) and resumable.
2. **WebSocket is an optional fast path** with reconnect + resume offset; fall back to chunked
   HTTP when the upgrade fails.
3. **LAN first:** if both peers report the same public IP to the relay, exchange local IPs and
   try a direct connection before using Cloudflare at all.
4. **Downloads:** send `Cache-Control: no-store` so large files are never cached.
5. **End-to-end encryption:** the relay only sees ciphertext. Room id = hash(code),
   key = HKDF(code); 4-word codes + server-side rate limiting. Upgrade to PAKE if the relay
   becomes public.
6. **Terms risk:** fine for personal use; if usage grows, move stored chunks to R2.

## Open questions (need a live test against our Tunnel)

- Does the 100 MB body limit apply to Cloudflare Tunnel hostnames?
- Does WebSocket work through an Access-protected app using service tokens?
- Actual WebSocket idle timeout on our plan.

## Sources

- https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/
- https://developers.cloudflare.com/changelog/post/2026-09-04-enterprise-self-serve-upload-limits/index.md
- https://developers.cloudflare.com/cache/concepts/default-cache-behavior/ (2026-09-14)
- https://developers.cloudflare.com/fundamentals/reference/connection-limits/ (2026-11-13)
- https://developers.cloudflare.com/network/websockets/ (2026-08-14)
- https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/ (2026-09-16)
- https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/ (2026-11-17)
- https://www.cloudflare.com/service-specific-terms-application-services/ (2026-09-28)
- https://blog.cloudflare.com/updated-tos/
- https://developers.cloudflare.com/cloudflare-one/traffic-policies/http-policies/ (2026-10-15)

# Browser spikes S0, S2, S3 (Chrome only; Firefox/WebKit manual)

Run: `bun test ./spikes/web/browser` (the leading `./` is required: root `bunfig.toml` sets `root = "packages"`,
so a bare `spikes/web/browser` filter matches nothing). 10 tests, ~18 s, all pass. Tests skip when Chrome is absent
(`chromeAvailable` in `browser.harness.ts`; override path with `CHROME_PATH`). Chrome stable on macOS, Bun 1.4.2.

## S0 CDP harness: PASS
Question: can a dependency-free Bun harness drive Chrome (load, click, DOM, downloads) under `bun test`?
- Launch + load + type + click + read DOM + download capture + close: **1.7-2.8 s** (limit 30 s). Profile and download dirs deleted; no Chrome left.
- Flags: `--headless=new --user-data-dir=<tmp> --remote-debugging-port=0 --no-first-run --no-default-browser-check --disable-extensions --disable-sync --password-store=basic --use-mock-keychain about:blank`.
- Port: poll `<profile>/DevToolsActivePort` (line 1 = port, line 2 = browser ws path); connect `ws://127.0.0.1:<port><path>` with Bun's global `WebSocket`.
- Working CDP: `Target.createTarget` + `Target.attachToTarget {flatten:true}` (then send with `sessionId`); `Page.navigate` + `Page.loadEventFired`;
  `Runtime.evaluate {awaitPromise, returnByValue, userGesture}`; `Input.dispatchMouseEvent` (pressed+released) for clicks; `Input.insertText` after `.focus()`;
  `Browser.setDownloadBehavior {behavior:"allow", downloadPath, eventsEnabled:true}` + `Browser.downloadProgress` (state inProgress/completed/canceled);
  `Network.requestWillBeSent` (request log; `requestsMatching(/\/v1\//)` proves zero /v1 calls); `Log.entryAdded` level error and `Runtime.exceptionThrown`/`consoleAPICalled` for errors;
  `Page.addScriptToEvaluateOnNewDocument` installs a `securitypolicyviolation` listener (`page.cspViolations()`). CSP blocks also appear in `Log.entryAdded`.
- Gotcha: `Browser.downloadProgress` is a browser-level event (no sessionId); listen on the browser, not the page.
- Harness is 208 lines (`browser.harness.ts`), ready to promote to `packages/web/test/e2e/browser.harness.ts`.

## S2 Service Worker stream download (Chrome): PASS
Question: can a SW at `/sw.js` (scope `/`) serve `/dl/<id>` as a ReadableStream fed from the page, intact, bounded memory, failing cleanly?
- 300 MiB, SHA-256 of saved file == source: **match**. 1.2-6.0 s. Process-tree RSS baseline ~770-800 MB, peak **+110 MB** (no growth with file size; 300 MB file).
- Mid-stream `controller.error()` after 50 MiB: CDP reports `state: "canceled"` (that is how interrupted downloads show up), `totalBytes 0`; **no file left** in the download dir (Chrome removes the partial).
- Design that worked: page sends `{type:"start", id, name}` with a `MessageChannel` port in the transfer list (**use `event.ports[0]` in the SW, not `event.data.port`**);
  SW replies `"registered"` on the port; page then triggers the download. SW `ReadableStream.pull()` posts `"pull"` and awaits one `{chunk}|{done}|{error}` reply
  (pull-based backpressure; chunk `ArrayBuffer` transferred). SW headers: `content-type: application/octet-stream`, `content-disposition: attachment; filename="..."`. `skipWaiting()` + `clients.claim()` make the first page controlled.
- **Gotcha: `<a download href="/dl/id">.click()` bypasses the SW in Chrome** (request hit the origin server, saved the server's HTML). A **hidden iframe** (`iframe.src = "/dl/<id>"`) is intercepted. Use the iframe (StreamSaver style).
- Wait for the SW to ack the stream registration before navigating, otherwise the fetch can arrive first.
- `typeof showSaveFilePicker` in headless Chrome: `"function"` (not invoked; needs a user gesture and a native dialog, so not automatable here).
- Firefox/WebKit: **manual only, not run**.

## S3 WebSocket subprotocol auth: PASS (with one important Bun gotcha)
Question: does `Sec-WebSocket-Protocol: nguirim.v1, bearer.<token>` work for browsers, old header-only clients, via Cloudflare, under CSP `connect-src 'self'`?
1. Chrome `new WebSocket(url, ["nguirim.v1","bearer.<t>"])` connects, `ws.protocol === "nguirim.v1"`: **pass**. Wrong/missing token or token-only: refused before upgrade (`window` onerror).
2. Old CLI (Bun `new WebSocket(url, {headers:{Authorization}})`, no protocols): **pass**, `ws.protocol === ""`.
3. `cloudflared tunnel --url http://localhost:<port>` quick tunnel (came up in a few seconds): Chrome over **wss** pass (protocol `nguirim.v1`, no CSP violation); old header client over wss pass. Process killed after.
4. Page with `Content-Security-Policy: ... connect-src 'self'`: same-origin `ws://` (and `wss://` via the tunnel) opens with **zero violations**. Control: `ws://127.0.0.1:<port>` from a `localhost` page is blocked (`violates ... connect-src 'self'`), so the listener works. `'self'` covers ws/wss to the same host in current Chrome.

Bun upgrade code:
```ts
const offered = (req.headers.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim());
// plain object; a Headers instance does NOT suppress Bun's auto-echo
const headers = offered.includes("nguirim.v1") ? { "Sec-WebSocket-Protocol": "nguirim.v1" } : undefined;
if (server.upgrade(req, { headers })) return;
```
Measured raw 101 responses (Bun 1.4.2):
| server.upgrade headers | client offers | response Sec-WebSocket-Protocol |
|---|---|---|
| none | `nguirim.v1, bearer.x` | `nguirim.v1` (auto-echo of FIRST) |
| none | `bearer.x, nguirim.v1` | **`bearer.x` (token echoed!)** |
| none | nothing | no header |
| `{...: "nguirim.v1"}` | either order | `nguirim.v1` only (explicit wins) |
| `{...: ""}` | any | empty header AND auto-echo (duplicate; worse) |
| `new Headers({...})` | `bearer.x, nguirim.v1` | `bearer.x` (ignored, auto-echo) |
- Bun cannot be made to echo *nothing* when protocols were offered. Policy: if offered and `nguirim.v1` is absent, **reject with 400 before upgrade** (tested: token-only offer refused).
  Never set the header when nothing was offered: an unsolicited echo makes Bun clients fail (old CLI timed out when the server echoed `nguirim.v1` to a client that offered none).
- Chrome failure messages (both fail the connection, `onerror` then close 1006): echo of a different value: `'Sec-WebSocket-Protocol' header value 'other.v9' in response does not match any of sent values`;
  no echo at all (raw TCP server): `Sent non-empty 'Sec-WebSocket-Protocol' header but no response was received`.
- Elysia 1.x (`packages/server`): a `beforeHandle({set}) { set.headers["sec-websocket-protocol"] = "nguirim.v1" }` echoed `nguirim.v1` for both offer orders (checked with a Bun client in a scratch script, not in the repo; the unset case was not measured on Elysia).
- Firefox/WebKit: **manual only, not run**.

## Recommendations
- Track B (server): use the explicit echo + 400-on-missing-`nguirim.v1` rule above, including in `relay-ws.route.ts` via Elysia `beforeHandle` or a raw upgrade; add the test "token listed first is never echoed". Keep Authorization-header auth working (case 2). Keep tokens out of the query string.
  Authenticate in `beforeHandle` from either source; the current `open()` re-reads `request.headers.get("authorization")` at `relay-ws.route.ts:67-ish` and must use the same extraction.
- Track C (web): download with a hidden iframe to `/dl/<id>`, never an anchor; ack SW registration via the MessageChannel before navigating; pull-based stream; treat `canceled` as the failure state in e2e.
  Always offer `["nguirim.v1", "bearer.<token>"]` with `nguirim.v1` first and assert `ws.protocol === "nguirim.v1"`. A CSP of `connect-src 'self'` is sufficient for ws/wss to the relay origin in Chrome.
- Promote `browser.harness.ts` as-is; run e2e with `bun test ./packages/web/test/e2e` style paths (mind `root = "packages"`).

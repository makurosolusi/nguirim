// Drives the real /app/ page through the CDP harness: pick files, send, receive, read screens.
import type { Browser, Page } from "./browser.harness.ts";
import type { Relay } from "./relay.server.ts";

/** Chrome flags so a second tab is not throttled while the first one is in front. */
export const NO_THROTTLE = [
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
];

/** Init script: tier a off (headless cannot answer a save picker). */
export const NO_PICKER = `Object.defineProperty(window, "showSaveFilePicker", { value: undefined, configurable: true });`;
/** Init script: no Service Worker API at all, so Save falls to the Blob tier. */
export const NO_SW = `Object.defineProperty(Navigator.prototype, "serviceWorker", { get: () => undefined, configurable: true });`;
/** Init script: every WebSocket closes before opening, so the core falls back to HTTP chunks. */
export const WS_CLOSED = `window.WebSocket = function () {
  const ws = { binaryType: "", close() {}, send() {} };
  setTimeout(() => ws.onclose?.({ code: 1006 }), 0);
  return ws;
};`;
/** Init script: record object URLs the page creates (tier c must create none on failure). */
export const COUNT_BLOB_URLS = `window.__blobUrls = 0; const __cou = URL.createObjectURL; URL.createObjectURL = (b) => (window.__blobUrls++, __cou(b));`;
/** Init script: flip one byte inside the second large WebSocket frame this page sends. */
export const FLIP_WS_BYTE = `(() => { const send = WebSocket.prototype.send; let big = 0;
  WebSocket.prototype.send = function (data) {
    if (typeof data !== "string" && data.byteLength > 4096 && ++big === 2) {
      const copy = new Uint8Array(data.buffer ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data).slice();
      copy[100] ^= 0xff;
      return send.call(this, copy);
    }
    return send.call(this, data);
  };
})();`;

const sel = JSON.stringify;

/** Open /app/ with optional init scripts; waits until the page controls its SW when it has one. */
export async function openApp(
  b: Browser,
  relay: Relay,
  init: string[] = [NO_PICKER],
): Promise<Page> {
  const page = await b.newPage();
  for (const source of init) await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  await page.goto(`${relay.url}/app/`);
  await page.waitFor(`!navigator.serviceWorker || navigator.serviceWorker.controller`);
  return page;
}

/** Wait until screen `state` is the visible one. */
export const waitView = (page: Page, state: string, timeoutMs = 20_000) =>
  page.waitFor(`document.querySelector('[data-view="${state}"]')?.hidden === false`, timeoutMs);

/** Wait for one of `states`; returns which one showed. */
export async function waitAnyView(
  page: Page,
  states: string[],
  timeoutMs = 20_000,
): Promise<string> {
  const list = sel(states);
  await page.waitFor(
    `${list}.some((s) => document.querySelector('[data-view="' + s + '"]')?.hidden === false)`,
    timeoutMs,
  );
  return page.eval(
    `${list}.find((s) => document.querySelector('[data-view="' + s + '"]')?.hidden === false)`,
  );
}

/** textContent of the `[data-text=key]` slot inside the visible screen (or anywhere). */
export const slot = (page: Page, key: string): Promise<string> =>
  page.eval(
    `(document.querySelector('[data-view]:not([hidden]) [data-text=${sel(key)}]') ?? document.querySelector('[data-text=${sel(key)}]'))?.textContent ?? ""`,
  );

/** Scroll `selector` into view, then click it for real (the harness clicks at viewport coordinates). */
export async function tap(page: Page, selector: string): Promise<void> {
  await page.eval(
    `document.querySelector(${sel(selector)}).scrollIntoView({ block: "center", behavior: "instant" })`,
  );
  await page.click(selector);
}

/** Click the `[data-action]` button of the visible screen. */
export const act = (page: Page, action: string) =>
  tap(page, `[data-view]:not([hidden]) [data-action=${sel(action)}]`);

/** Set files on an `<input type=file>` from disk paths (a folder input takes one directory). */
export async function setFiles(page: Page, input: string, files: string[]): Promise<void> {
  const { result } = await page.send("Runtime.evaluate", {
    expression: `document.querySelector(${sel(input)})`,
  });
  await page.send("DOM.setFileInputFiles", { files, objectId: result.objectId });
}

/** Start sending what `pick` chose and return the code shown on the waiting screen. */
export async function webSend(
  page: Page,
  pick: () => Promise<void>,
  action = "send-files",
): Promise<string> {
  await pick();
  if (action === "send-files")
    await page.waitFor(`!document.querySelector('[data-action="send-files"]').hidden`);
  await act(page, action);
  await waitView(page, "send-waiting");
  return slot(page, "code");
}

/** Type `code` on the Receive tab and tap Receive. */
export async function webReceive(page: Page, code: string): Promise<void> {
  await tap(page, '[data-mode="receive"]');
  await page.eval(`document.querySelector("#code-input").value = ""`);
  await page.type("#code-input", code);
  await act(page, "receive");
}

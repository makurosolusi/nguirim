// App entry: take the code out of the URL first, check the browser, register the SW, wire controllers.
import { createShell } from "./app.shell.ts";
import { registerAppServiceWorker } from "./lifecycle.service.ts";
import { BROWSER_TOO_OLD, NEEDS_HTTPS } from "./messages.ts";
import { bindReceive } from "./receive.controller.ts";
import { bindSend } from "./send.controller.ts";
import { setShown, setText } from "./view.ts";

// Before anything else: the code must not linger in history, sync or a later Referer.
const code = location.hash.slice(1); // links we make hold plain words; the parser forgives the rest
if (location.hash) history.replaceState(null, "", location.pathname + location.search);

/** True when every API the transfer needs exists. */
function supported(): boolean {
  return (
    typeof AbortSignal.any === "function" &&
    typeof crypto?.subtle?.encrypt === "function" &&
    typeof ReadableStream === "function" &&
    typeof TransformStream === "function"
  );
}

if (!supported()) {
  setText("unsupported", isSecureContext ? BROWSER_TOO_OLD : NEEDS_HTTPS);
  setShown("unsupported", true);
  (document.querySelector("[data-app]") as HTMLElement).hidden = true;
} else {
  // Tier b of the downloads; without a SW (private mode, old browser) Save falls back on its own.
  if (navigator.serviceWorker) {
    registerAppServiceWorker().catch((err: unknown) =>
      console.warn(`service worker registration failed: ${String(err)}`),
    );
  }
  const shell = createShell();
  bindSend(shell);
  bindReceive(shell);
  // A share link only prefills: nothing joins until the person taps Receive (link scanners must not).
  if (code) {
    const input = document.querySelector("#code-input") as HTMLInputElement;
    input.value = code;
    input.dispatchEvent(new Event("input")); // runs the live code hint
    shell.switchTo("receive");
    (
      document.querySelector('[data-view="receive-idle"] [data-action="receive"]') as HTMLElement
    ).focus();
  } else shell.switchTo("send");
}

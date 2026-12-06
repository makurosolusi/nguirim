// Receive: code → core startReceive → text shown at once, or an offer card → Save (sink) / Decline.
import { type ReceiveSession, startReceive } from "@nguirim/core";
import type { Shell } from "./app.shell.ts";
import { codeHint } from "./code.hint.ts";
import { BLOB_CAP_BYTES, browserEnv, detectTier, openDownload } from "./download.service.ts";
import { holdWakeLock } from "./lifecycle.service.ts";
import { errorSentence, TOO_BIG_FOR_BROWSER, UserError } from "./messages.ts";
import { createProgressView } from "./progress.view.ts";
import { relayServer, webTransportEnv } from "./relay.env.ts";
import { toast } from "./toast.view.ts";
import { type SavePlan, saveInto, savePlan } from "./unpack.service.ts";
import { formatBytes, setText } from "./view.ts";

/** Text up to this size is accepted without asking and shown in the page. */
export const TEXT_AUTO_ACCEPT_BYTES = 1024 * 1024;
/** Errors in the code hint wait this long after the last keystroke (no shouting mid-word). */
const HINT_ERROR_DELAY_MS = 600;
const codeInput = () => document.querySelector("#code-input") as HTMLInputElement;
const plural = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;

/** Live validation under the code input; errors show after a pause, the rest at once. */
function bindCodeHint(input: HTMLInputElement): () => void {
  const hint = document.querySelector("#code-hint") as HTMLElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const update = () => {
    clearTimeout(timer);
    const h = codeHint(input.value);
    const apply = () => {
      hint.textContent = h.text;
      hint.dataset.tone = h.tone;
      input.setAttribute("aria-invalid", String(h.tone === "error"));
    };
    if (h.tone === "error") timer = setTimeout(apply, HINT_ERROR_DELAY_MS);
    else apply();
  };
  input.addEventListener("input", update);
  return update;
}

/** Wire the Receive half of the page. */
export function bindReceive(shell: Shell): void {
  let ctrl: AbortController | null = null;
  let session: ReceiveSession | null = null;
  let plan: SavePlan | null = null;
  let started = 0;
  let release = () => {};
  let progress = createProgressView();
  const input = codeInput();
  const refreshHint = bindCodeHint(input);
  refreshHint(); // a share link may have prefilled the input
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter")
      (
        document.querySelector('[data-view="receive-idle"] [data-action="receive"]') as HTMLElement
      ).click();
  });
  // Pasting a code anywhere on the Receive tab fills the input.
  document.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text").trim() ?? "";
    if (shell.active() !== "receive" || ctrl || !text || e.target === input) return;
    e.preventDefault();
    shell.go("receive-idle");
    input.value = text;
    refreshHint();
    input.focus();
  });

  const finish = () => {
    release();
    ctrl = null;
    session = null;
    plan = null;
  };
  const fail = (err: unknown) => {
    const cancelled = ctrl?.signal.aborted;
    finish();
    if (cancelled) return shell.go("receive-idle");
    setText("receive-error", errorSentence(err, "receive", shell.hiddenSince(started)));
    shell.go("receive-error");
  };

  shell.on("receive", "receive", async () => {
    if (ctrl) return;
    if (!input.value.trim()) {
      input.focus();
      return toast("Type the code from the sending device first.");
    }
    ctrl = new AbortController();
    progress = createProgressView();
    started = Date.now();
    release = holdWakeLock();
    setText("joining", "Joining and checking the code…");
    shell.go("receive-joining");
    try {
      const s = await startReceive({
        server: relayServer(),
        env: webTransportEnv,
        code: input.value,
        signal: ctrl.signal,
        onEvent: (e) => progress.onEvent(e),
      });
      session = s;
      const { kind, name, fileCount, bytes, size = bytes } = s.offer;
      if (kind === "text" && bytes <= TEXT_AUTO_ACCEPT_BYTES) {
        let text = "";
        await s.accept(async (plain) => {
          text = await new Response(plain).text();
        });
        setText("received-text", text);
        setText("received-count", plural(text.length, "character"));
        finish();
        return shell.go("receive-text");
      }
      plan = savePlan(s.offer); // refuses unsafe names and too many files before the card shows
      const what = kind === "text" ? "text" : `${fileCount} file${fileCount === 1 ? "" : "s"}`;
      setText("offer", name);
      setText("offer-meta", `${what} · ${formatBytes(size)}`);
      setText("what", `${name} · ${what}`);
      shell.go("receive-offer");
    } catch (err) {
      await session?.reject().catch(() => undefined); // refused offer: tell the sender; best effort
      fail(err);
    }
  });

  shell.on("receive", "save", () => {
    const s = session;
    const p = plan;
    if (!s || !p) return;
    session = null; // a second Save tap must not accept twice
    plan = null;
    // A zip's final size is unknown up front; its tar length is close enough for the Blob cap.
    if (p.zip && detectTier(browserEnv()) === "blob" && s.offer.bytes > BLOB_CAP_BYTES) {
      void s.reject().catch(() => undefined); // best effort; the sender also times out
      return fail(new UserError(TOO_BIG_FOR_BROWSER));
    }
    // Called synchronously in the click: the save picker needs the user gesture.
    const opening = openDownload(p.name, p.size);
    shell.go("receive-receiving");
    opening
      .then(
        (sink) => saveInto(s, sink, p),
        async (err) => {
          await s.reject().catch(() => undefined); // the error below is the one to show
          throw err;
        },
      )
      .then(() => {
        const size = s.offer.size ?? s.offer.bytes;
        setText("receive-done", `Saved ${p.name} (${formatBytes(size)}).`);
        progress.summary("receive", p.name, size);
        finish();
        shell.go("receive-done");
      }, fail);
  });

  shell.on("receive", "decline", () => {
    const s = session;
    finish();
    shell.go("receive-idle");
    void s?.reject().catch(() => undefined); // declining twice or after the sender left is harmless
  });
  shell.on("receive", "cancel", () => ctrl?.abort(new Error("cancelled by the user")));
  shell.on("receive", "restart", () => shell.go("receive-idle"));
  shell.on("receive", "copy-text", () => {
    const text = document.querySelector('[data-text="received-text"]')?.textContent ?? "";
    navigator.clipboard.writeText(text).then(
      () => toast("Copied to the clipboard."),
      () => toast("Copy failed — select the text and copy it by hand."),
    );
  });
}

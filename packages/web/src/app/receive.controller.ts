// Receive: code → core startReceive → text shown at once, or an offer card → Save (sink) / Decline.
import { type ReceiveSession, startReceive, type TransferEvent } from "@nguirim/core";
import type { Shell } from "./app.shell.ts";
import {
  BLOB_CAP_BYTES,
  browserEnv,
  detectTier,
  openDownload,
  type Sink,
} from "./download.service.ts";
import { holdWakeLock } from "./lifecycle.service.ts";
import { errorSentence, TOO_BIG_FOR_BROWSER, UserError } from "./messages.ts";
import { relayServer, webTransportEnv } from "./relay.env.ts";
import { type SavePlan, savePlan, unpack } from "./unpack.service.ts";
import { formatBytes, setProgress, setText } from "./view.ts";

/** Text up to this size is accepted without asking and shown in the page. */
export const TEXT_AUTO_ACCEPT_BYTES = 1024 * 1024;
const BIDI_GLOBAL = /[؜‎‏‪-‮⁦-⁩]/g;

/** `name` with bidi controls made visible as `[U+202E]`, so it reads as what it is. */
export const visibleName = (name: string): string =>
  name.replace(
    BIDI_GLOBAL,
    (c) => `[U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}]`,
  );

const codeInput = () => document.querySelector("#code-input") as HTMLInputElement;

function onEvent(e: TransferEvent): void {
  if (e.type === "transport") {
    setText("transport", e.via);
    setProgress(0);
  } else if (e.type === "progress") {
    setProgress(e.total ? e.bytes / e.total : 1);
    setText("progress-text", `${formatBytes(e.bytes)} of ${formatBytes(e.total)}`);
  }
}

/** Wire the Receive half of the page. */
export function bindReceive(shell: Shell): void {
  let ctrl: AbortController | null = null;
  let session: ReceiveSession | null = null;
  let started = 0;
  let release = () => {};

  const finish = () => {
    release();
    ctrl = null;
    session = null;
  };
  const fail = (err: unknown) => {
    const cancelled = ctrl?.signal.aborted;
    finish();
    if (cancelled) return shell.go("receive-idle");
    setText("receive-error", errorSentence(err, "receive", shell.hiddenSince(started)));
    shell.go("receive-error");
  };

  /** Pipe the verified plaintext into `sink`; only a stream that ended clean is committed. */
  const save = async (s: ReceiveSession, sink: Sink, plan: SavePlan) => {
    await s.accept(async (plain) => {
      try {
        await unpack(plain, plan, s.offer.kind).pipeTo(sink.writable);
        await sink.commit();
      } catch (err) {
        await sink.abort(err); // a failed pipe leaves the download open; this removes it
        throw err;
      }
    });
  };

  shell.on("receive", "receive", async () => {
    if (ctrl) return;
    ctrl = new AbortController();
    started = Date.now();
    release = holdWakeLock();
    setText("joining", "Joining and checking the code…");
    shell.go("receive-joining");
    try {
      const s = await startReceive({
        server: relayServer(),
        env: webTransportEnv,
        code: codeInput().value,
        signal: ctrl.signal,
        onEvent,
      });
      session = s;
      const { kind, name, fileCount, bytes, size = bytes } = s.offer;
      if (kind === "text" && bytes <= TEXT_AUTO_ACCEPT_BYTES) {
        let text = "";
        await s.accept(async (plain) => {
          text = await new Response(plain).text();
        });
        setText("received-text", text);
        finish();
        return shell.go("receive-text");
      }
      const what = kind === "text" ? "text" : `${fileCount} file${fileCount === 1 ? "" : "s"}`;
      setText("offer", `${visibleName(name)} — ${what}, ${formatBytes(size)}`);
      shell.go("receive-offer");
    } catch (err) {
      fail(err);
    }
  });

  shell.on("receive", "save", () => {
    const s = session;
    if (!s) return;
    const plan = savePlan(s.offer);
    // A zip's final size is unknown up front; its tar length is close enough for the Blob cap.
    if (plan.zip && detectTier(browserEnv()) === "blob" && s.offer.bytes > BLOB_CAP_BYTES) {
      void s.reject().catch(() => undefined); // best effort; the sender also times out
      return fail(new UserError(TOO_BIG_FOR_BROWSER));
    }
    // Called synchronously in the click: the save picker needs the user gesture.
    const opening = openDownload(visibleName(plan.name), plan.size);
    setProgress(0);
    setText("progress-text", "");
    shell.go("receive-receiving");
    opening
      .then(
        (sink) => save(s, sink, plan),
        async (err) => {
          await s.reject().catch(() => undefined); // the error below is the one to show
          throw err;
        },
      )
      .then(() => {
        setText(
          "receive-done",
          `Saved ${visibleName(plan.name)} (${formatBytes(s.offer.size ?? s.offer.bytes)}).`,
        );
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
      () => setText("status", "Copied."),
      () => setText("status", "Copy failed — select the text and copy it by hand."),
    );
  });
}

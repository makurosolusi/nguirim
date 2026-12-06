// Send: files, folder or text → offer and payload → core startSend → code, link, QR → progress → done.
import { type OfferInfo, startSend, type TransferEvent } from "@nguirim/core";
import { MAX_TRANSFER_BYTES } from "@nguirim/shared";
import type { Shell } from "./app.shell.ts";
import { bindPicker, type PickedFile } from "./files.picker.ts";
import { holdWakeLock } from "./lifecycle.service.ts";
import { errorSentence, TOO_LARGE_TO_SEND, UserError } from "./messages.ts";
import { renderQr } from "./qr.view.ts";
import { relayServer, shareLink, webTransportEnv } from "./relay.env.ts";
import { planFiles } from "./tar-files.service.ts";
import { formatBytes, setProgress, setShown, setText } from "./view.ts";

/** What one send offers and streams. */
interface Source {
  offer: OfferInfo;
  payload(): ReadableStream<Uint8Array>;
}

const $ = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function textSource(text: string): Source {
  const blob = new Blob([text]);
  return {
    offer: { kind: "text", name: "text", fileCount: 1, bytes: blob.size },
    payload: () => blob.stream(),
  };
}

/** Show progress and the transport badge for core events. */
function onEvent(shell: Shell, e: TransferEvent): void {
  if (e.type === "connected") {
    setText("connected", "Connected — starting the transfer…");
    shell.go("send-connected");
  } else if (e.type === "transport") {
    setText("transport", e.via);
    setProgress(0);
    shell.go("send-sending");
  } else if (e.type === "progress") {
    setProgress(e.total ? e.bytes / e.total : 1);
    setText("progress-text", `${formatBytes(e.bytes)} of ${formatBytes(e.total)}`);
  }
}

/** Wire the Send half of the page. */
export function bindSend(shell: Shell): void {
  let picked: PickedFile[] = [];
  let running: AbortController | null = null;
  let link = "";

  const run = async (source: Source) => {
    if (running) return;
    const ctrl = new AbortController();
    running = ctrl;
    const started = Date.now();
    const release = holdWakeLock();
    // ponytail: abort on pagehide makes the core DELETE the room with a plain fetch; a keepalive
    // DELETE needs the room URL + token, which core's SendSession does not expose yet.
    const leave = () => ctrl.abort(new Error("page hidden for good"));
    addEventListener("pagehide", leave);
    try {
      if (source.offer.bytes > MAX_TRANSFER_BYTES) throw new UserError(TOO_LARGE_TO_SEND);
      setText("creating", "Creating a code on the relay…");
      shell.go("send-creating");
      const session = await startSend({
        server: relayServer(),
        env: webTransportEnv,
        signal: ctrl.signal,
        onEvent: (e) => onEvent(shell, e),
      });
      link = shareLink(session.code);
      setText("code", session.code);
      setText("link", link);
      renderQr($<SVGElement>("[data-qr]"), link);
      setShown("share", typeof navigator.share === "function");
      shell.go("send-waiting");
      await session.transfer(source.offer, source.payload);
      const { kind, fileCount, bytes, size = bytes } = source.offer;
      const what = kind === "text" ? "text" : plural(fileCount, "file");
      setText("send-done", `Sent ${what} (${formatBytes(size)}).`);
      shell.go("send-done");
    } catch (err) {
      if (ctrl.signal.aborted) {
        shell.go("send-idle");
        return;
      }
      setText("send-error", errorSentence(err, "send", shell.hiddenSince(started)));
      shell.go("send-error");
    } finally {
      removeEventListener("pagehide", leave);
      release();
      running = null;
    }
  };

  const showPicked = (files: PickedFile[]) => {
    picked = files;
    const bytes = files.reduce((n, p) => n + p.file.size, 0);
    setText("picked", `${plural(files.length, "file")} (${formatBytes(bytes)}) ready to send.`);
    setShown("picked", files.length > 0);
  };
  bindPicker({
    zone: $<HTMLElement>("[data-dropzone]"),
    files: $<HTMLInputElement>("#pick-files"),
    folder: $<HTMLInputElement>("#pick-folder"),
    onPick: showPicked,
    onError: (err) => {
      setText(
        "send-error",
        `That folder could not be read — ${String((err as Error)?.message ?? err)}`,
      );
      shell.go("send-error");
    },
  });

  const fail = (err: unknown) => {
    setText("send-error", errorSentence(err, "send"));
    shell.go("send-error");
  };
  shell.on("send", "send-files", () => {
    try {
      void run(planFiles(picked));
    } catch (err) {
      fail(err);
    }
  });
  shell.on("send", "send-text", () => {
    const text = $<HTMLTextAreaElement>("#send-text").value;
    if (text) void run(textSource(text));
    else $<HTMLTextAreaElement>("#send-text").focus();
  });
  shell.on("send", "cancel", () => running?.abort(new Error("cancelled by the user")));
  shell.on("send", "restart", () => {
    showPicked([]);
    shell.go("send-idle");
  });
  shell.on("send", "copy-link", () => {
    navigator.clipboard.writeText(link).then(
      () => setText("status", "Link copied."),
      () => setText("status", "Copy failed — select the link and copy it by hand."),
    );
  });
  shell.on("send", "share", () => {
    navigator.share({ title: "nguirim", url: link }).catch((err: unknown) => {
      // Closing the share sheet rejects with AbortError: not a failure worth showing.
      if ((err as Error)?.name !== "AbortError")
        setText("status", "Sharing failed — copy the link instead.");
    });
  });
}

// Send: files, folder, paste or text → offer and payload → core startSend → code, link, QR → progress → done.
import { type OfferInfo, startSend, type TransferEvent } from "@nguirim/core";
import { MAX_TRANSFER_BYTES } from "@nguirim/shared";
import type { Shell } from "./app.shell.ts";
import { renderFileList } from "./files.list.view.ts";
import { bindPicker, type PickedFile } from "./files.picker.ts";
import { describeFiles, summarizeFiles } from "./files.summary.ts";
import { holdWakeLock } from "./lifecycle.service.ts";
import { errorSentence, TOO_LARGE_TO_SEND, UserError } from "./messages.ts";
import { createProgressView } from "./progress.view.ts";
import { renderQr } from "./qr.view.ts";
import { relayServer, shareLink, webTransportEnv } from "./relay.env.ts";
import { planFiles } from "./tar-files.service.ts";
import { toast } from "./toast.view.ts";
import { formatBytes, setShown, setText } from "./view.ts";

/** What one send offers and streams, and how the done screen names it. */
interface Source {
  offer: OfferInfo;
  payload(): ReadableStream<Uint8Array>;
  what: string;
}

const $ = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const plural = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;

function textSource(text: string): Source {
  const blob = new Blob([text]);
  return {
    offer: { kind: "text", name: "text", fileCount: 1, bytes: blob.size },
    payload: () => blob.stream(),
    what: `Text (${plural(text.length, "character")})`,
  };
}

const copy = (text: string, done: string, failed: string) =>
  navigator.clipboard.writeText(text).then(
    () => toast(done),
    () => toast(failed),
  );

/** True when a keyboard paste should go to the field it happens in. */
const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName));

/** Wire the Send half of the page. */
export function bindSend(shell: Shell): void {
  let picked: PickedFile[] = [];
  let running: AbortController | null = null;
  let link = "";
  let code = "";
  const textArea = $<HTMLTextAreaElement>("#send-text");

  const run = async (source: Source) => {
    if (running) return;
    const ctrl = new AbortController();
    running = ctrl;
    const started = Date.now();
    const release = holdWakeLock();
    const progress = createProgressView();
    const onEvent = (e: TransferEvent) => {
      progress.onEvent(e);
      if (e.type === "connected") {
        setText("connected", "Waiting for the receiver to accept…");
        shell.go("send-connected");
      } else if (e.type === "transport") shell.go("send-sending");
    };
    // Aborting makes the core close the room with a keepalive DELETE, which survives the unload.
    const leave = () => ctrl.abort(new Error("page hidden for good"));
    addEventListener("pagehide", leave);
    try {
      if (source.offer.bytes > MAX_TRANSFER_BYTES) throw new UserError(TOO_LARGE_TO_SEND);
      setText("creating", "Creating a code on the relay…");
      setText("what", source.what);
      shell.go("send-creating");
      const session = await startSend({
        server: relayServer(),
        env: webTransportEnv,
        signal: ctrl.signal,
        onEvent,
      });
      code = session.code;
      link = shareLink(code);
      setText("code", code);
      setText("link", link);
      setText("cli-cmd", `nguirim ${code}`);
      renderQr($<SVGElement>("[data-qr]"), link);
      setShown("share", typeof navigator.share === "function");
      shell.go("send-waiting");
      await session.transfer(source.offer, source.payload);
      const { kind, fileCount, bytes, size = bytes } = source.offer;
      const what = kind === "text" ? "text" : plural(fileCount, "file");
      setText("send-done", `Sent ${what} (${formatBytes(size)}).`);
      progress.summary("send", source.what, size);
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

  const list = $<HTMLElement>("[data-file-list]");
  const row = $<HTMLTemplateElement>("[data-file-row]");
  const showPicked = (files: PickedFile[]) => {
    picked = files;
    renderFileList(list, row, files);
    setText("picked", summarizeFiles(files.map((p) => p.file.size)));
    setShown("picked", files.length > 0);
  };
  /** New picks join the list (same path replaces), and bring the Send screen to the front. */
  const addPicked = (files: PickedFile[]) => {
    if (running || files.length === 0) return;
    const paths = new Set(files.map((f) => f.path));
    showPicked([...picked.filter((p) => !paths.has(p.path)), ...files]);
    shell.go("send-idle");
    shell.switchTo("send");
  };
  list.addEventListener("click", (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>("[data-remove]");
    if (!btn) return;
    showPicked(picked.filter((_, i) => i !== Number(btn.dataset.index)));
    if (picked.length === 0) $<HTMLElement>("#pick-files").focus();
  });

  const fail = (err: unknown) => {
    setText("send-error", errorSentence(err, "send"));
    shell.go("send-error");
  };
  bindPicker({
    zone: document.body,
    files: $<HTMLInputElement>("#pick-files"),
    folder: $<HTMLInputElement>("#pick-folder"),
    onPick: addPicked,
    onError: (err) =>
      fail(
        new UserError(`That folder could not be read — ${String((err as Error)?.message ?? err)}`),
      ),
  });

  const countChars = () => setText("char-count", plural(textArea.value.length, "character"));
  textArea.addEventListener("input", countChars);
  // Paste anywhere on the Send tab: files join the list, text lands in the text box.
  document.addEventListener("paste", (e) => {
    if (running || shell.active() !== "send") return;
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length) {
      e.preventDefault();
      addPicked(files.map((file) => ({ file, path: file.name })));
      toast(`Added ${plural(files.length, "file")} from the clipboard.`);
      return;
    }
    const text = e.clipboardData?.getData("text") ?? "";
    if (!text || editable(e.target)) return;
    e.preventDefault();
    shell.go("send-idle");
    textArea.value = text;
    countChars();
    textArea.focus();
  });

  shell.on("send", "send-files", () => {
    try {
      void run({ ...planFiles(picked), what: describeFiles(picked.map((p) => p.path)) });
    } catch (err) {
      fail(err);
    }
  });
  shell.on("send", "send-text", () => {
    const text = textArea.value;
    if (text) void run(textSource(text));
    else {
      textArea.focus();
      toast("Type or paste some text first.");
    }
  });
  shell.on("send", "clear", () => showPicked([]));
  shell.on("send", "cancel", () => running?.abort(new Error("cancelled by the user")));
  shell.on("send", "restart", () => {
    showPicked([]);
    shell.go("send-idle");
  });
  shell.on("send", "copy-code", () =>
    copy(code, "Code copied.", "Copy failed — select the code and copy it by hand."),
  );
  shell.on("send", "copy-link", () =>
    copy(link, "Link copied.", "Copy failed — select the link and copy it by hand."),
  );
  shell.on("send", "share", () => {
    navigator
      .share({ title: "nguirim", text: `Code: ${code}`, url: link })
      .catch((err: unknown) => {
        // Closing the share sheet rejects with AbortError: not a failure worth showing.
        if ((err as Error)?.name !== "AbortError") toast("Sharing failed — copy the link instead.");
      });
  });
}

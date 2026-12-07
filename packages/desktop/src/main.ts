// Desktop entry: IPC + bridge hub, web shell, Send/Receive controllers, panels, shortcuts, drops, Rust events.
import { createShell } from "@nguirim/web/app/app.shell.ts";
import { codeHint } from "@nguirim/web/app/code.hint.ts";
import { setShown, setText } from "@nguirim/web/app/view.ts";
import { createBridgeHub } from "./bridge.hub.ts";
import { type Ipc, tauriIpc } from "./bridge.ipc.ts";
import { domView } from "./desktop.view.ts";
import { bindPanels } from "./panels.controller.ts";
import { createReceive } from "./receive.controller.ts";
import { addRecent } from "./recent.store.ts";
import { createSend } from "./send.controller.ts";
import { loadSettings } from "./settings.store.ts";
import { isMac, revealLabel, shortcutFor } from "./shortcut.keys.ts";

/** Errors in the code hint wait this long after the last keystroke, as on the web. */
const HINT_ERROR_DELAY_MS = 600;
const $ = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const ua = navigator.userAgent;
const mac = isMac(ua);

/** True when typing should go to the focused field, not to a shortcut. */
const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

async function boot(ipc: Ipc): Promise<void> {
  const store = localStorage;
  const hub = await createBridgeHub(ipc);
  const shell = createShell();
  const base = domView(shell);
  // An offer needs an answer: bring its screen forward even from a panel or the other tab.
  const view = {
    ...base,
    go(state: Parameters<typeof base.go>[0]) {
      if (state === "receive-offer" && panels.open() !== "onboarding") {
        panels.show(null, false); // close without restoring focus: the offer heading takes it
        shell.switchTo("receive");
      }
      base.go(state);
      if (state === "receive-idle") void receive.showDest();
    },
  };
  const deps = {
    ipc,
    hub,
    view,
    settings: () => loadSettings(store),
    addRecent: (e: Parameters<typeof addRecent>[1]) => void addRecent(store, e),
  };
  const send = createSend(deps);
  const receive = createReceive(deps);
  const panels = bindPanels({ ipc, hub, view, store, ua, onClose: () => void receive.showDest() });
  const dialog = $<HTMLDialogElement>("[data-shortcuts]");

  setText("mod", mac ? "⌘" : "Ctrl");
  setText("reveal-label", revealLabel(ua));
  // The Quick Action is macOS only; Windows gets its Explorer verb from the installer.
  if (!mac) $<HTMLElement>("#set-finderAction")?.parentElement?.setAttribute("hidden", "");

  // Send tab.
  const textArea = $<HTMLTextAreaElement>("#send-text");
  const countChars = () =>
    setText(
      "char-count",
      `${textArea.value.length.toLocaleString()} character${textArea.value.length === 1 ? "" : "s"}`,
    );
  textArea.addEventListener("input", countChars);
  $<HTMLElement>("[data-file-list]").addEventListener("click", (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>("[data-remove]");
    if (btn) send.remove(Number(btn.dataset.index));
  });
  const sendActions: Record<string, () => void> = {
    "pick-files": send.pickFiles,
    "pick-folder": send.pickFolder,
    "send-files": send.sendFiles,
    "send-text": () => send.sendText(textArea.value),
    clear: send.clear,
    cancel: send.cancel,
    restart: () => {
      send.restart();
      textArea.value = "";
      countChars();
    },
    "copy-code": () => void send.copyCode(),
    "copy-link": send.copyLink,
  };
  for (const [action, fn] of Object.entries(sendActions)) shell.on("send", action, fn);

  // Receive tab.
  const input = $<HTMLInputElement>("#code-input");
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener("input", () => {
    clearTimeout(hintTimer);
    const h = codeHint(input.value);
    if (h.tone === "error") hintTimer = setTimeout(() => view.hint(h), HINT_ERROR_DELAY_MS);
    else view.hint(h);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void receive.receive(input.value);
  });
  const receiveActions: Record<string, () => void> = {
    receive: () => void receive.receive(input.value),
    accept: receive.accept,
    decline: receive.decline,
    cancel: receive.cancel,
    "change-dest": () => void receive.changeDest(),
    reveal: receive.reveal,
    "open-folder": receive.openFolder,
    "copy-text": receive.copyText,
    restart: receive.restart,
  };
  for (const [action, fn] of Object.entries(receiveActions)) shell.on("receive", action, fn);

  // Shortcuts dialog.
  document.addEventListener("click", (e) => {
    const ui = (e.target as Element | null)?.closest<HTMLElement>("[data-ui]")?.dataset.ui;
    if (ui === "help") dialog.showModal();
    else if (ui === "close-help") dialog.close();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close(); // a click on the backdrop
  });

  const toTab = (mode: "send" | "receive") => {
    panels.show(null);
    shell.switchTo(mode);
    if (mode === "receive" && !receive.busy()) {
      void receive.showDest();
      input.focus();
    }
  };
  document.addEventListener("keydown", (e) => {
    const action = shortcutFor(e, mac);
    if (!action || dialog.open) return;
    if (action === "copy-code") {
      // Only on the code screen and only when nothing is selected: ⌘C keeps its normal meaning.
      if (editable(e.target) || getSelection()?.toString() || panels.open()) return;
      if (send.copyCode()) e.preventDefault();
      return;
    }
    if (action === "escape") {
      // A panel (or the welcome) only closes on Esc; it never cancels a transfer behind it.
      if (panels.open()) {
        if (panels.open() !== "onboarding") panels.show(null);
      } else if (shell.active() === "send") send.escape();
      else receive.escape();
      return;
    }
    e.preventDefault();
    if (action === "pick-files" || action === "pick-folder") {
      panels.show(null);
      shell.switchTo("send");
      if (action === "pick-files") send.pickFiles();
      else send.pickFolder();
    } else if (action === "tab-send") toTab("send");
    else if (action === "tab-receive") toTab("receive");
    else if (action === "settings") panels.show(panels.open() === "settings" ? null : "settings");
    else if (action === "help") dialog.showModal();
    else if (action === "hide")
      ipc.invoke("hide_window").catch((err: unknown) => console.warn(`hide: ${String(err)}`));
  });

  // Drops onto the window (Tauri gives real paths) and pre-filled paths from Finder / the tray.
  const over = (on: boolean) => {
    if (on) document.body.dataset.over = "";
    else delete document.body.dataset.over;
  };
  const addPaths = (paths: string[]) => {
    panels.show(null);
    send.add(paths);
  };
  await Promise.all([
    ipc.listen("tauri://drag-enter", (p) => {
      setText(
        "drop-hint",
        send.busy()
          ? "Finish or cancel the current transfer first."
          : "Files and folders are added to the Send list.",
      );
      over(Boolean(p?.paths?.length));
    }),
    ipc.listen("tauri://drag-leave", () => over(false)),
    ipc.listen("tauri://drag-drop", (p) => {
      over(false);
      addPaths(p.paths ?? []);
    }),
    ipc.listen("prefill", (p) => addPaths(p.paths)),
    ipc.listen("navigate", ({ to }) => {
      if (to === "send" || to === "receive") toTab(to);
      else if (to === "settings" || to === "recent") panels.show(to);
    }),
    ipc.listen("notification-action", ({ id, action }) => receive.notification(id, action)),
  ]);

  void receive.showDest();
  if (!loadSettings(store).onboarded) panels.show("onboarding");
  else shell.switchTo("send");
}

const ipc = tauriIpc();
if (!ipc) {
  setShown("main", false);
  setShown("no-tauri", true);
} else {
  boot(ipc)
    .catch((err: unknown) => console.error(`desktop UI failed to start: ${String(err)}`))
    // Rust keeps the window hidden until the first paint is ready (no white flash, timing budget).
    .finally(() =>
      requestAnimationFrame(() =>
        setTimeout(() =>
          ipc.invoke("ui_ready").catch((err: unknown) => console.warn(`ui_ready: ${String(err)}`)),
        ),
      ),
    );
}

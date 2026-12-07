// Send: paths (dialog, drop, prefill) or text → bridge `send` → code, link, QR → progress → done (pure).
import type { BridgeCommand, BridgeEvent, PlanItem } from "@nguirim/core";
import { describeFiles, fileKind } from "@nguirim/web/app/files.summary.ts";
import { formatBytes } from "@nguirim/web/app/view.ts";
import { DEFAULT_RELAY } from "@nguirim/web/site.ts";
import { BridgeError, type BridgeHub, type BridgeRun } from "./bridge.hub.ts";
import type { Ipc } from "./bridge.ipc.ts";
import { bridgeSentence, CANT_START, TEXT_TOO_LONG } from "./desktop.messages.ts";
import type { DesktopView, ProgressView } from "./desktop.view.ts";
import type { RecentEntry } from "./recent.store.ts";
import type { Settings } from "./settings.store.ts";

/** What a controller needs from the app; tests pass fakes. */
export interface ControllerDeps {
  ipc: Ipc;
  hub: BridgeHub;
  view: DesktopView;
  settings(): Settings;
  addRecent(entry: RecentEntry): void;
  now?: () => number;
}

/** Same cap as the bridge's text command. */
export const MAX_TEXT_BYTES = 1024 * 1024;
/** Shown when a second transfer is started while one runs. */
export const BUSY = "Finish or cancel the current transfer first.";
/** Shown when the local network was expected but blocked. */
export const LAN_BLOCKED = "Your firewall blocked the local network; this goes through the relay.";

type Phase = "idle" | "creating" | "waiting" | "connected" | "sending";

export const plural = (n: number, noun: string) =>
  `${n.toLocaleString()} ${noun}${n === 1 ? "" : "s"}`;
/** Last path segment, for either separator. */
export const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

const MEDIA: [RegExp, string][] = [
  [/\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|svg|raw|dng)$/i, "image"],
  [/\.(mp4|mov|m4v|mkv|webm|avi|wmv)$/i, "video"],
  [/\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?)$/i, "audio"],
];
/** Icon group from the name alone (the desktop has paths, not MIME types). */
export const kindOf = (name: string) => MEDIA.find(([re]) => re.test(name))?.[1] ?? fileKind(name);

/** One file-list row for a path, measured or not. */
function rowOf(path: string, plan?: PlanItem) {
  const name = plan?.name ?? baseName(path);
  if (!plan) return { name, kind: kindOf(name), size: "…", title: path };
  const size =
    plan.kind === "dir"
      ? `${formatBytes(plan.bytes)} · ${plural(plan.fileCount, "file")}`
      : formatBytes(plan.bytes);
  return { name, kind: plan.kind === "dir" ? "dir" : kindOf(name), size, title: path };
}

/** Wire the Send half; returns the actions the page, shortcuts and Rust events call. */
export function createSend(d: ControllerDeps) {
  const now = d.now ?? Date.now;
  const v = d.view;
  let paths: string[] = [];
  const plans = new Map<string, PlanItem>();
  let planSeq = 0;
  let phase: Phase = "idle";
  let run: BridgeRun | null = null;
  let code = "";
  let link = "";
  /** Esc pressed before the bridge process existed: cancel as soon as it does. */
  let cancelPending = false;

  const server = () => d.settings().relayUrl;
  const busy = () => phase !== "idle";

  const render = () => {
    v.files(paths.map((p) => rowOf(p, plans.get(p))));
    v.shown("picked", paths.length > 0);
    const measured = paths.every((p) => plans.has(p));
    const total = paths.reduce((n, p) => n + (plans.get(p)?.bytes ?? 0), 0);
    const files = paths.reduce((n, p) => n + (plans.get(p)?.fileCount ?? 0), 0);
    v.text("picked", measured ? `${plural(files, "file")} · ${formatBytes(total)}` : "Measuring…");
  };

  const measure = () => {
    const todo = paths.filter((p) => !plans.has(p));
    if (todo.length === 0) return render();
    const seq = ++planSeq;
    render();
    d.hub.request(server(), { t: "plan", paths: todo }, "plan").then(
      (ev) => {
        for (const item of ev.items) plans.set(item.path, item);
        if (seq === planSeq) render();
      },
      (err: unknown) => {
        if (seq !== planSeq) return;
        paths = paths.filter((p) => plans.has(p)); // unmeasurable paths leave the list
        render();
        v.toast(err instanceof BridgeError ? err.event.message : CANT_START);
      },
    );
  };

  /** Add paths to the list (same path once) and bring the Send tab forward. */
  const add = (more: readonly string[]) => {
    if (busy()) return v.toast(BUSY);
    if (more.length === 0) return;
    paths = [...paths.filter((p) => !more.includes(p)), ...more];
    v.go("send-idle");
    v.switchTo("send");
    measure();
  };

  const fail = (sentence: string) => {
    phase = "idle";
    run = null;
    v.text("send-error", sentence);
    v.go("send-error");
  };

  const start = async (cmd: BridgeCommand, what: string, kind: "files" | "text", size: number) => {
    if (busy()) return v.toast(BUSY);
    const { offline } = d.settings();
    const progress: ProgressView = v.progress();
    let via = "";
    let total = size;
    phase = "creating";
    v.text("creating", offline ? "Creating a code…" : "Creating a code on the relay…");
    v.text("what", what);
    v.go("send-creating");
    cancelPending = false;
    let ended = false;
    const onEvent = (ev: BridgeEvent, r: BridgeRun) => {
      run = r;
      if (ev.t === "done" || (ev.t === "error" && ev.fatal)) ended = true;
      if (ev.t === "code") {
        code = ev.code;
        link = ev.offline ? "" : `${server() || DEFAULT_RELAY}/app/#${code}`;
        v.text("code", code);
        v.text("link", link);
        v.text("cli-cmd", `nguirim ${code}`);
        v.shown("share-link", !ev.offline);
        if (link) v.qr(link);
        phase = "waiting";
        v.go("send-waiting");
      } else if (ev.t === "mode") {
        v.shown("share-link", false);
        v.toast("No internet — using the local network. The receiver must be on the same Wi-Fi.");
      } else if (ev.t === "lan") v.toast(LAN_BLOCKED);
      else if (ev.t === "event") {
        const e = ev.e;
        progress.onEvent(e);
        if (e.type === "connected") {
          phase = "connected";
          v.text("connected", "Waiting for the receiver to accept…");
          v.go("send-connected");
        } else if (e.type === "transport") {
          via = e.via;
          phase = "sending";
          v.go("send-sending");
        } else if (e.type === "progress" && !size) total = e.total;
      } else if (ev.t === "done") {
        run = null;
        phase = "idle";
        code = "";
        if (ev.cancelled) return v.go("send-idle");
        if (ev.declined)
          return fail(bridgeSentence({ code: "REJECTED", message: "" }, "send", offline));
        const count =
          kind === "text" ? 1 : paths.reduce((n, p) => n + (plans.get(p)?.fileCount ?? 0), 0);
        v.text(
          "send-done",
          `Sent ${kind === "text" ? "text" : plural(count, "file")} (${formatBytes(total)}).`,
        );
        progress.summary("send", what, total);
        v.go("send-done");
        clearList(); // the next pick or drop starts a fresh list
        d.addRecent({
          dir: "sent",
          name: what,
          bytes: total,
          fileCount: count,
          via: ev.via ?? via,
          at: now(),
        });
      } else if (ev.t === "error") {
        if (ev.fatal) fail(bridgeSentence(ev, "send", offline));
        else console.warn(`send: bridge warning ${ev.code}`);
      }
    };
    try {
      const r = await d.hub.start(server(), cmd, onEvent);
      if (ended) return;
      run = r; // events may not have come yet: Esc during "creating" needs the run now
      if (cancelPending) cancel();
    } catch (err) {
      console.warn(`send: ${String(err)}`);
      fail(CANT_START);
    }
  };

  const cancel = () => {
    if (!run) {
      cancelPending = phase === "creating";
      return;
    }
    run.write({ t: "cancel" }).catch((err: unknown) => console.warn(`send cancel: ${String(err)}`));
  };

  const clearList = () => {
    paths = [];
    plans.clear();
    planSeq++;
    render();
  };

  const pick = (cmd: "pick_files" | "pick_folder") => {
    if (busy()) return v.toast(BUSY);
    d.ipc.invoke(cmd).then(
      (picked) => add(typeof picked === "string" ? [picked] : (picked ?? [])),
      (err: unknown) => {
        console.warn(`${cmd}: ${String(err)}`);
        v.toast("The file dialog could not open — drop the files on the window instead.");
      },
    );
  };

  return {
    add,
    busy,
    pickFiles: () => pick("pick_files"),
    pickFolder: () => pick("pick_folder"),
    remove(index: number) {
      const p = paths[index];
      paths = paths.filter((_, i) => i !== index);
      if (p) plans.delete(p);
      render();
      if (paths.length === 0) v.focus('[data-action="pick-files"]');
    },
    clear: clearList,
    sendFiles() {
      if (paths.length === 0) return v.toast("Choose files or a folder first.");
      const names = paths.map((p) => plans.get(p)?.name ?? baseName(p));
      const what = describeFiles(names);
      const size = paths.every((p) => plans.has(p))
        ? paths.reduce((n, p) => n + (plans.get(p)?.bytes ?? 0), 0)
        : 0;
      void start({ t: "send", paths, offline: d.settings().offline }, what, "files", size);
    },
    sendText(text: string) {
      if (!text) {
        v.focus("#send-text");
        return v.toast("Type or paste some text first.");
      }
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_TEXT_BYTES) return v.toast(TEXT_TOO_LONG);
      const what = `Text (${plural(text.length, "character")})`;
      void start({ t: "send", text, offline: d.settings().offline }, what, "text", bytes);
    },
    cancel,
    /** Esc: cancel before data flows; false when there was nothing to cancel. */
    escape(): boolean {
      if (phase !== "creating" && phase !== "waiting" && phase !== "connected") return false;
      cancel();
      return true;
    },
    /** ⌘C on the code screen; false when no code is shown. */
    copyCode(): boolean {
      if (phase !== "waiting" || !code) return false;
      v.copy(code, "Code copied.", "Copy failed — select the code and copy it by hand.");
      return true;
    },
    copyLink() {
      if (link) v.copy(link, "Link copied.", "Copy failed — select the link and copy it by hand.");
    },
    restart() {
      clearList();
      v.go("send-idle");
    },
  };
}

/** The Send actions. */
export type SendController = ReturnType<typeof createSend>;

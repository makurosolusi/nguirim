// Receive: code → bridge `receive` → offer card (Accept / Decline, folder) → progress → done or text (pure).
import type { BridgeEvent, OfferInfo } from "@nguirim/core";
import { CodeError, parseCode } from "@nguirim/shared";
import { formatBytes } from "@nguirim/web/app/view.ts";
import type { BridgeRun } from "./bridge.hub.ts";
import { bridgeSentence, CANT_START } from "./desktop.messages.ts";
import type { ProgressView } from "./desktop.view.ts";
import { BUSY, baseName, type ControllerDeps, LAN_BLOCKED, plural } from "./send.controller.ts";

/** Text up to this size is accepted without asking (nothing touches the disk), as on the web. */
export const TEXT_AUTO_ACCEPT_BYTES = 1024 * 1024;

type Phase = "idle" | "joining" | "offer" | "receiving";

// C0/C1 controls and the bidi overrides/isolates the web sender refuses (web tar-files BIDI_CHARS):
// a sender-chosen name must not reorder or hide text on the offer card.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const UNSAFE_DISPLAY = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** A sender-chosen name made safe to show. */
export const displayName = (name: string) => name.replace(UNSAFE_DISPLAY, "") || "Untitled";

/** The folder that holds `path` (either separator). */
const parentOf = (path: string) => path.replace(/[\\/][^\\/]*[\\/]?$/, "") || path;

/** Show `path` in Finder / Explorer; a moved or deleted file gets a toast. */
export function revealPath(d: Pick<ControllerDeps, "ipc" | "view">, path: string): void {
  d.ipc.invoke("reveal", { path }).catch((err: unknown) => {
    console.warn(`reveal: ${String(err)}`);
    d.view.toast("Could not show the file — it may have been moved or deleted.");
  });
}

/** Wire the Receive half; returns the actions the page, shortcuts and Rust events call. */
export function createReceive(d: ControllerDeps) {
  const now = d.now ?? Date.now;
  const v = d.view;
  let phase: Phase = "idle";
  let run: BridgeRun | null = null;
  /** Bumped per transfer: events of an older (declined, cancelled) run are ignored. */
  let gen = 0;
  let dest = "";
  /** Folder picked with Change on the Receive screen for this session; "" = the Settings folder. */
  let chosenDest = "";
  let cancelPending = false;
  let items: string[] = [];
  let text = "";

  const write = (t: "accept" | "decline" | "cancel") => {
    if (!run) {
      if (t === "cancel") cancelPending = phase === "joining";
      return;
    }
    run.write({ t }).catch((err: unknown) => console.warn(`receive ${t}: ${String(err)}`));
  };
  /** Where the next receive saves: Change pick, else Settings, else the OS Downloads folder. */
  const destination = async () =>
    chosenDest || d.settings().downloadDir || (await d.ipc.downloadDir());
  const fail = (sentence: string) => {
    phase = "idle";
    run = null;
    v.text("receive-error", sentence);
    v.go("receive-error");
  };

  const onEvent =
    (my: number, offline: boolean, progress: ProgressView) => (ev: BridgeEvent, r: BridgeRun) => {
      if (my !== gen) return;
      run = r;
      if (ev.t === "offer") return showOffer(ev.offer);
      if (ev.t === "lan") return v.toast(LAN_BLOCKED);
      if (ev.t === "mode") return v.toast("No internet — receiving over the local network.");
      if (ev.t === "event") {
        progress.onEvent(ev.e);
        if (ev.e.type === "transport" && phase === "receiving") v.go("receive-receiving");
        return;
      }
      if (ev.t === "error") {
        if (ev.fatal) fail(bridgeSentence(ev, "receive", offline));
        else console.warn(`receive: bridge warning ${ev.code}`);
        return;
      }
      if (ev.t !== "done") return;
      run = null;
      phase = "idle";
      const via = ev.via ?? "";
      if (ev.cancelled || ev.declined) return v.go("receive-idle");
      if (ev.text !== undefined) {
        text = ev.text;
        v.text("received-text", text);
        v.text("received-count", plural(text.length, "character"));
        v.go("receive-text");
        const name = `Text (${plural(text.length, "character")})`;
        const bytes = new TextEncoder().encode(text).length;
        return d.addRecent({ dir: "received", name, bytes, fileCount: 1, via, at: now() });
      }
      items = ev.items ?? [];
      // A done without an offer (bridge bug) still lands on a sane done screen.
      const o: OfferInfo = offer ?? {
        kind: "files",
        name: items[0] ? baseName(items[0]) : "Files",
        fileCount: items.length,
        bytes: 0,
      };
      const name = displayName(o.name);
      const size = o.size ?? o.bytes;
      const folder = items[0] ? parentOf(items[0]) : dest;
      v.text("receive-done", `Saved ${name} (${formatBytes(size)}) in ${baseName(folder)}.`);
      progress.summary("receive", name, size);
      v.go("receive-done");
      d.addRecent({
        dir: "received",
        name,
        bytes: size,
        fileCount: o.fileCount,
        via,
        at: now(),
        items,
      });
    };

  let offer: OfferInfo | null = null;
  const showOffer = (o: OfferInfo) => {
    offer = o;
    if (o.kind === "text" && o.bytes <= TEXT_AUTO_ACCEPT_BYTES) {
      phase = "receiving";
      v.text("joining", "Receiving the text…");
      return write("accept");
    }
    phase = "offer";
    const what = o.kind === "text" ? "text" : plural(o.fileCount, "file");
    const size = formatBytes(o.size ?? o.bytes);
    const name = displayName(o.name);
    v.text("offer", name);
    v.text("offer-meta", `${what} · ${size}`);
    v.text("what", `${name} · ${what}`);
    v.text("dest", dest);
    v.go("receive-offer");
  };

  return {
    busy: () => phase !== "idle",
    async receive(input: string) {
      if (phase !== "idle") return v.toast(BUSY);
      if (!input.trim()) {
        v.focus("#code-input");
        return v.toast("Type the code from the sending device first.");
      }
      let code: string;
      try {
        const p = parseCode(input);
        code = `${p.nameplate}-${p.password}`;
      } catch (err) {
        if (!(err instanceof CodeError)) throw err;
        v.hint({ tone: "error", text: `${err.message}.`.replace(/\?\.$/, "?") });
        return v.focus("#code-input");
      }
      const s = d.settings();
      const my = ++gen;
      phase = "joining";
      cancelPending = false;
      offer = null;
      v.text("joining", "Joining and checking the code…");
      v.go("receive-joining");
      try {
        dest = await destination();
        const progress = v.progress();
        const r = await d.hub.start(
          s.relayUrl,
          { t: "receive", code, dest, offline: s.offline },
          onEvent(my, s.offline, progress),
        );
        if (my !== gen || (phase as Phase) === "idle") return; // a done or error came first
        run = r; // Esc while joining needs the run before any event arrives
        if (cancelPending) write("cancel");
      } catch (err) {
        console.warn(`receive: ${String(err)}`);
        if (my === gen) fail(CANT_START);
      }
    },
    accept() {
      if (phase !== "offer") return;
      phase = "receiving";
      write("accept");
      v.go("receive-receiving");
    },
    decline() {
      if (phase !== "offer") return;
      write("decline");
      gen++;
      phase = "idle";
      run = null;
      v.go("receive-idle");
    },
    cancel: () => write("cancel"),
    /** Esc: cancel while joining, decline an offer; false when there was nothing to stop. */
    escape(): boolean {
      if (phase === "joining") write("cancel");
      else if (phase === "offer") this.decline();
      else return false;
      return true;
    },
    /** Accept/Decline pressed on the OS notification for transfer `id`. */
    notification(id: string, action: string) {
      if (run?.id !== id) return;
      if (action === "accept") this.accept();
      else if (action === "decline") this.decline();
    },
    /** Fill the "Saves to" line of the Receive screen. */
    async showDest() {
      try {
        v.text("dest", await destination());
      } catch (err) {
        console.warn(`downloadDir: ${String(err)}`);
      }
    },
    /** Change on the Receive screen: the folder for receives in this session (Settings keeps the default). */
    async changeDest() {
      if (phase !== "idle") return;
      try {
        const picked = await d.ipc.invoke("pick_dest");
        if (!picked) return;
        chosenDest = picked;
        v.text("dest", picked);
      } catch (err) {
        console.warn(`pick_dest: ${String(err)}`);
        v.toast("The folder dialog could not open — change the folder in Settings.");
      }
    },
    reveal() {
      if (items[0]) revealPath(d, items[0]);
    },
    openFolder() {
      const path = items[0] ? parentOf(items[0]) : dest;
      if (!path) return;
      d.ipc.invoke("open_folder", { path }).catch((err: unknown) => {
        console.warn(`open_folder: ${String(err)}`);
        v.toast("Could not open the folder — it may have been moved.");
      });
    },
    copyText: () =>
      v.copy(
        text,
        "Copied to the clipboard.",
        "Copy failed — select the text and copy it by hand.",
      ),
    restart: () => v.go("receive-idle"),
  };
}

/** The Receive actions. */
export type ReceiveController = ReturnType<typeof createReceive>;

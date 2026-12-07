// Test doubles: an IPC that records invokes and lets tests emit Rust events, and a recording view.
import type { BridgeEvent } from "@nguirim/core";
import type { CodeHint } from "@nguirim/web/app/code.hint.ts";
import type { ViewState } from "@nguirim/web/app/view.ts";
import type { Ipc, IpcEvents } from "../src/bridge.ipc.ts";
import type { DesktopView, FileRow } from "../src/desktop.view.ts";
import { DEFAULT_SETTINGS, type Settings } from "../src/settings.store.ts";

type Listener = (payload: unknown) => void;

/** A fake Rust side; `answer` maps a started command to the bridge events it prints. */
export function fakeIpc(answer: (cmd: { t: string }) => BridgeEvent[] = () => [], readyV = 1) {
  const listeners = new Map<string, Listener[]>();
  const calls: { cmd: string; args: Record<string, unknown> | undefined }[] = [];
  const results: Record<string, unknown> = {};
  let failStart = false;
  const emit = <E extends keyof IpcEvents>(event: E, payload: IpcEvents[E]) => {
    for (const fn of listeners.get(event) ?? []) fn(payload);
  };
  const line = (id: string, ev: BridgeEvent | Record<string, unknown>) =>
    emit("bridge", { id, line: JSON.stringify(ev) });
  const ipc: Ipc = {
    invoke: (async (cmd: string, args?: Record<string, unknown>) => {
      calls.push({ cmd, args });
      if (cmd === "transfer_start") {
        if (failStart) throw new Error("sidecar missing");
        const id = String(args?.id);
        const parsed = JSON.parse(String(args?.commandLine)) as { t: string };
        queueMicrotask(() => {
          line(id, { t: "ready", v: readyV, version: "0.1.0" });
          for (const ev of answer(parsed)) line(id, ev);
        });
      }
      return results[cmd] ?? null;
    }) as Ipc["invoke"],
    listen: async (event, fn) => {
      listeners.set(event, [...(listeners.get(event) ?? []), fn as Listener]);
      return () => undefined;
    },
    downloadDir: async () => "/home/me/Downloads",
    hide: async () => undefined,
  };
  return {
    ipc,
    calls,
    results,
    emit,
    line,
    failStart: () => {
      failStart = true;
    },
    /** Ids of started transfers, in order. */
    ids: () => calls.filter((c) => c.cmd === "transfer_start").map((c) => String(c.args?.id)),
    /** Parsed lines written to running transfers. */
    writes: () =>
      calls
        .filter((c) => c.cmd === "transfer_write")
        .map((c) => JSON.parse(String(c.args?.line)) as Record<string, unknown>),
    started: () =>
      calls
        .filter((c) => c.cmd === "transfer_start")
        .map((c) => JSON.parse(String(c.args?.commandLine)) as Record<string, unknown>),
  };
}

/** A view that records what the controllers did. */
export function fakeView() {
  const texts: Record<string, string> = {};
  const shown: Record<string, boolean> = {};
  const states: ViewState[] = [];
  const toasts: string[] = [];
  const copied: string[] = [];
  const hints: CodeHint[] = [];
  const focused: string[] = [];
  const events: unknown[] = [];
  const summaries: unknown[][] = [];
  let rows: FileRow[] = [];
  let mode: "send" | "receive" = "send";
  const view: DesktopView = {
    go: (s) => void states.push(s),
    switchTo: (m) => {
      mode = m;
    },
    active: () => mode,
    text: (k, v) => {
      texts[k] = v;
    },
    shown: (k, on) => {
      shown[k] = on;
    },
    toast: (m) => void toasts.push(m),
    copy: (t) => void copied.push(t),
    progress: () => ({
      onEvent: (e) => void events.push(e),
      summary: (...a) => void summaries.push(a),
    }),
    files: (r) => {
      rows = r;
    },
    qr: (link) => {
      texts.__qr = link;
    },
    hint: (h) => void hints.push(h),
    focus: (s) => void focused.push(s),
  };
  return {
    view,
    texts,
    shown,
    states,
    toasts,
    copied,
    hints,
    focused,
    events,
    summaries,
    rows: () => rows,
    last: () => states.at(-1),
  };
}

/** Settings with overrides. */
export const settingsOf = (patch: Partial<Settings> = {}) => ({ ...DEFAULT_SETTINGS, ...patch });

/** Let queued microtasks and promise chains run. */
export const tick = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

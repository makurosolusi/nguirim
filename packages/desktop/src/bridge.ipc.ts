// Typed IPC to the Rust shell over `window.__TAURI__` (withGlobalTauri); no @tauri-apps/api dependency.

/** Rust commands the UI may call (PLAN/desktop-plan.md §7) and their arguments and results. */
export interface IpcCommands {
  transfer_start: { args: { id: string; server: string; commandLine: string }; result: undefined };
  transfer_write: { args: { id: string; line: string }; result: undefined };
  ui_ready: { args: undefined; result: undefined };
  reveal: { args: { path: string }; result: undefined };
  open_folder: { args: { path: string }; result: undefined };
  set_launch_at_login: { args: { on: boolean }; result: undefined };
  set_finder_action: { args: { on: boolean }; result: undefined };
  /** Native dialogs: null when the person cancels. */
  pick_files: { args: undefined; result: string[] | null };
  pick_folder: { args: undefined; result: string[] | null };
  pick_dest: { args: undefined; result: string | null };
}

/** Events Rust (or the webview) emits, with their payloads. */
export interface IpcEvents {
  bridge: { id: string; line: string };
  "bridge-exit": { id: string; code: number | null };
  "notification-action": { id: string; action: string };
  prefill: { paths: string[] };
  navigate: { to: string };
  "tauri://drag-enter": { paths: string[] };
  "tauri://drag-leave": unknown;
  "tauri://drag-drop": { paths: string[] };
}

/** One command name. */
export type IpcCommand = keyof IpcCommands;
/** One event name. */
export type IpcEvent = keyof IpcEvents;

/** What the controllers use to talk to Rust; tests pass a fake. */
export interface Ipc {
  invoke<C extends IpcCommand>(
    cmd: C,
    ...args: IpcCommands[C]["args"] extends undefined ? [] : [IpcCommands[C]["args"]]
  ): Promise<IpcCommands[C]["result"]>;
  listen<E extends IpcEvent>(event: E, fn: (payload: IpcEvents[E]) => void): Promise<() => void>;
  /** The OS Downloads folder (absolute). */
  downloadDir(): Promise<string>;
  /** Hide the window (the tray keeps the app). */
  hide(): Promise<void>;
}

/** The slice of `window.__TAURI__` this file uses. */
interface TauriGlobal {
  core: { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };
  event: {
    listen(event: string, fn: (e: { payload: unknown }) => void): Promise<() => void>;
  };
  path: { downloadDir(): Promise<string> };
  window: { getCurrentWindow(): { hide(): Promise<void> } };
}

/** The Tauri IPC, or null when the page runs outside the desktop app (e.g. a plain browser). */
export function tauriIpc(g: { __TAURI__?: TauriGlobal } = globalThis as never): Ipc | null {
  const t = g.__TAURI__;
  if (!t) return null;
  return {
    invoke: (cmd, ...args) =>
      t.core.invoke(cmd, args[0] as Record<string, unknown> | undefined) as never,
    listen: (event, fn) => t.event.listen(event, (e) => fn(e.payload as never)),
    downloadDir: () => t.path.downloadDir(),
    hide: () => t.window.getCurrentWindow().hide(),
  };
}

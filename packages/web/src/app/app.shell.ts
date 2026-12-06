// Screen routing for the two modes, click delegation by data-action, and background tracking.
import { show, type ViewState } from "./view.ts";

/** The two halves of the app. */
export type Mode = "send" | "receive";

/** What the controllers use to drive the page. */
export interface Shell {
  /** Move `state`'s mode to `state`; shown at once when that mode's tab is active. */
  go(state: ViewState): void;
  /** Make `mode` the visible tab (its current screen). */
  switchTo(mode: Mode): void;
  /** Run `fn` on clicks of `[data-action=action]` inside a screen of `mode`. */
  on(mode: Mode, action: string, fn: () => void): void;
  /** The visible tab. */
  active(): Mode;
  /** True when the tab was hidden at any time since `t` (Date.now() ms). */
  hiddenSince(t: number): boolean;
}

/** Wire the tab buttons and the click delegation on `doc`. */
export function createShell(doc: Document = document): Shell {
  const current: Record<Mode, ViewState> = { send: "send-idle", receive: "receive-idle" };
  const handlers = new Map<string, () => void>();
  let active: Mode = "send";
  let lastHidden = -1;
  const switchTo = (mode: Mode) => {
    active = mode;
    show(current[mode], doc);
  };
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "hidden") lastHidden = Date.now();
  });
  doc.addEventListener("click", (e) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>("[data-action], [data-mode]");
    if (!el) return;
    const mode = el.dataset.mode;
    if (mode === "send" || mode === "receive") return switchTo(mode);
    const owner = el.closest<HTMLElement>("[data-view]")?.dataset.view?.split("-")[0];
    handlers.get(`${owner}:${el.dataset.action}`)?.();
  });
  return {
    go(state) {
      const mode = state.split("-")[0] as Mode;
      current[mode] = state;
      if (mode === active) show(state, doc);
    },
    switchTo,
    active: () => active,
    on: (mode, action, fn) => void handlers.set(`${mode}:${action}`, fn),
    hiddenSince: (t) => lastHidden >= t,
  };
}

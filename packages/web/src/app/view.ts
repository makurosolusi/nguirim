// View state machine: toggles `hidden` and `textContent` only (no innerHTML: Trusted Types is 'none').

/** Every screen of the app; one `[data-view]` section per state. */
export const VIEW_STATES = [
  "send-idle",
  "send-creating",
  "send-waiting",
  "send-connected",
  "send-sending",
  "send-done",
  "send-error",
  "receive-idle",
  "receive-joining",
  "receive-verifying",
  "receive-text",
  "receive-offer",
  "receive-receiving",
  "receive-done",
  "receive-error",
] as const;
/** One of the app screens. */
export type ViewState = (typeof VIEW_STATES)[number];

/** The slice of an element the view touches. */
export interface ViewNode {
  hidden: boolean;
  textContent: string | null;
  dataset: Record<string, string | undefined>;
  setAttribute(name: string, value: string): void;
  focus?(): void;
  /** `<progress>` only. */
  value?: number;
  removeAttribute?(name: string): void;
}
/** The slice of a document the view queries. */
export interface ViewRoot {
  querySelectorAll(selector: string): ArrayLike<ViewNode>;
}

/** Show exactly one screen, mark the matching Send/Receive tab and focus the screen's `[data-focus]`. */
export function show(state: ViewState, root: ViewRoot = document): void {
  for (const n of Array.from(root.querySelectorAll("[data-view]"))) {
    n.hidden = n.dataset.view !== state;
  }
  const mode = state.split("-")[0];
  for (const n of Array.from(root.querySelectorAll("[data-mode]"))) {
    n.setAttribute("aria-pressed", String(n.dataset.mode === mode));
  }
  const target = Array.from(root.querySelectorAll(`[data-view="${state}"] [data-focus]`))[0];
  target?.focus?.();
}

/** Set the text of every `[data-text=key]` slot (a no-op for unknown keys). */
export function setText(key: string, text: string, root: ViewRoot = document): void {
  for (const n of Array.from(root.querySelectorAll(`[data-text="${key}"]`))) n.textContent = text;
}

/** Show or hide every `[data-show=key]` element. */
export function setShown(key: string, shown: boolean, root: ViewRoot = document): void {
  for (const n of Array.from(root.querySelectorAll(`[data-show="${key}"]`))) n.hidden = !shown;
}

/** Update every `<progress data-progress>`; `null` makes it indeterminate. */
export function setProgress(fraction: number | null, root: ViewRoot = document): void {
  for (const n of Array.from(root.querySelectorAll("[data-progress]"))) {
    if (fraction === null) n.removeAttribute?.("value");
    else n.value = Math.min(1, Math.max(0, fraction));
  }
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];
/** "1.2 MB", same units as the CLI (kept here: importing the landing's formatter splits a shared chunk). */
export function formatBytes(n: number): string {
  let v = n;
  let i = 0;
  for (; v >= 1024 && i < UNITS.length - 1; i++) v /= 1024;
  return `${i === 0 ? Math.round(v) : v.toFixed(1)} ${UNITS[i]}`;
}

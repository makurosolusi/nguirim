// The view the controllers drive: the web shell and view helpers bound to the page, plus desktop extras.
import type { Mode, Shell } from "@nguirim/web/app/app.shell.ts";
import type { CodeHint } from "@nguirim/web/app/code.hint.ts";
import { createProgressView } from "@nguirim/web/app/progress.view.ts";
import { renderQr } from "@nguirim/web/app/qr.view.ts";
import { toast } from "@nguirim/web/app/toast.view.ts";
import { setShown, setText, type ViewState } from "@nguirim/web/app/view.ts";

/** One row of the file list. */
export interface FileRow {
  name: string;
  /** Icon group: a web FileKind or "dir". */
  kind: string;
  /** "1.2 MB", "4.0 MB · 12 files", or "…" while measuring. */
  size: string;
  /** Full path, shown as the tooltip. */
  title: string;
}

/** Live progress of one transfer (web progress.view). */
export type ProgressView = ReturnType<typeof createProgressView>;

/** Everything the controllers change on screen; tests pass a recording fake. */
export interface DesktopView {
  go(state: ViewState): void;
  switchTo(mode: Mode): void;
  active(): Mode;
  text(key: string, value: string): void;
  shown(key: string, on: boolean): void;
  toast(message: string): void;
  copy(text: string, ok: string, failed: string): void;
  /** A fresh progress view for a new transfer. */
  progress(): ProgressView;
  files(rows: FileRow[]): void;
  qr(link: string): void;
  hint(h: CodeHint): void;
  focus(selector: string): void;
}

/** Rows drawn at most; the rest is one "and N more" line (same cap as the web list). */
const MAX_ROWS = 100;

function renderRows(rows: FileRow[]): void {
  const list = document.querySelector<HTMLElement>("[data-file-list]");
  const tpl = document.querySelector<HTMLTemplateElement>("[data-file-row]");
  if (!list || !tpl) return;
  const lis = rows.slice(0, MAX_ROWS).map((r, i) => {
    const li = (tpl.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    for (const icon of li.querySelectorAll("[data-kind]")) {
      if (icon.getAttribute("data-kind") !== r.kind) icon.remove();
    }
    const name = li.querySelector("[data-name]") as HTMLElement;
    name.textContent = r.name;
    name.title = r.title;
    (li.querySelector("[data-size]") as HTMLElement).textContent = r.size;
    const remove = li.querySelector("[data-remove]") as HTMLElement;
    remove.dataset.index = String(i);
    remove.setAttribute("aria-label", `Remove ${r.name}`);
    return li;
  });
  if (rows.length > MAX_ROWS) {
    const more = document.createElement("li");
    more.className = "px-3 py-2 text-sm text-muted-foreground";
    more.textContent = `and ${rows.length - MAX_ROWS} more`;
    lis.push(more);
  }
  list.replaceChildren(...lis);
}

/** The page-bound view over the web shell. */
export function domView(shell: Shell): DesktopView {
  return {
    go: shell.go,
    switchTo: shell.switchTo,
    active: shell.active,
    text: (k, v) => setText(k, v),
    shown: (k, on) => setShown(k, on),
    toast,
    copy: (text, ok, failed) =>
      void navigator.clipboard.writeText(text).then(
        () => toast(ok),
        () => toast(failed),
      ),
    progress: createProgressView,
    files: renderRows,
    qr: (link) => {
      const svg = document.querySelector<SVGElement>("[data-qr]");
      if (svg) renderQr(svg, link);
    },
    hint: (h) => {
      const hint = document.querySelector<HTMLElement>("#code-hint");
      if (hint) {
        hint.textContent = h.text;
        hint.dataset.tone = h.tone;
      }
      document
        .querySelector("#code-input")
        ?.setAttribute("aria-invalid", String(h.tone === "error"));
    },
    focus: (sel) => document.querySelector<HTMLElement>(sel)?.focus(),
  };
}

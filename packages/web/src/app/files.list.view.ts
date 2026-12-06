// Renders the picked-files list from the row <template> (DOM APIs only: Trusted Types is 'none').
import type { PickedFile } from "./files.picker.ts";
import { fileKind } from "./files.summary.ts";
import { formatBytes } from "./view.ts";

/** Rows drawn at most; the rest is one "and N more" line (a 10 000-file folder must not hang). */
const MAX_ROWS = 100;

/** Replace the rows of `list` with one per file; remove buttons carry `data-index`. */
export function renderFileList(
  list: HTMLElement,
  row: HTMLTemplateElement,
  files: readonly PickedFile[],
): void {
  const rows = files.slice(0, MAX_ROWS).map(({ file, path }, i) => {
    const li = (row.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    const kind = fileKind(path, file.type);
    for (const icon of li.querySelectorAll("[data-kind]")) {
      if (icon.getAttribute("data-kind") !== kind) icon.remove();
    }
    (li.querySelector("[data-name]") as HTMLElement).textContent = path;
    (li.querySelector("[data-size]") as HTMLElement).textContent = formatBytes(file.size);
    const remove = li.querySelector("[data-remove]") as HTMLElement;
    remove.dataset.index = String(i);
    remove.setAttribute("aria-label", `Remove ${path}`);
    return li;
  });
  if (files.length > MAX_ROWS) {
    const more = document.createElement("li");
    more.className = "px-3 py-2 text-sm text-muted-foreground";
    more.textContent = `and ${files.length - MAX_ROWS} more`;
    rows.push(more);
  }
  list.replaceChildren(...rows);
}

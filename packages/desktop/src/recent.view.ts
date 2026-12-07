// Recent panel rows: one meta line per entry (pure) and the DOM rendering from the row template.
import { transportInfo } from "@nguirim/web/app/progress.view.ts";
import { formatBytes, setShown } from "@nguirim/web/app/view.ts";
import type { RecentEntry } from "./recent.store.ts";
import { plural } from "./send.controller.ts";

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "just now", "5 minutes ago", "yesterday". */
export function timeAgo(at: number, now: number): string {
  const ms = now - at;
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (ms >= size) return rtf.format(-Math.floor(ms / size), unit);
  }
  return "just now";
}

/** "Received · 3 files · 4.2 MB · Local network · 5 minutes ago". */
export function recentMeta(e: RecentEntry, now: number): string {
  return [
    e.dir === "sent" ? "Sent" : "Received",
    plural(e.fileCount, "file"),
    formatBytes(e.bytes),
    e.via ? transportInfo(e.via).label : "",
    timeAgo(e.at, now),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Draw `entries` into the Recent list; Show buttons carry `data-index` into `entries`. */
export function renderRecent(entries: readonly RecentEntry[], now: number): void {
  const list = document.querySelector<HTMLElement>("[data-recent-list]");
  const tpl = document.querySelector<HTMLTemplateElement>("[data-recent-row]");
  if (!list || !tpl) return;
  list.replaceChildren(
    ...entries.map((e, i) => {
      const li = (tpl.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
      for (const icon of li.querySelectorAll("[data-dir]")) {
        if (icon.getAttribute("data-dir") !== e.dir) icon.remove();
      }
      (li.querySelector("[data-name]") as HTMLElement).textContent = e.name;
      (li.querySelector("[data-meta]") as HTMLElement).textContent = recentMeta(e, now);
      const reveal = li.querySelector<HTMLElement>("[data-reveal]") as HTMLElement;
      if (e.items?.length) {
        reveal.dataset.index = String(i);
        reveal.setAttribute("aria-label", `Show ${e.name}`);
      } else reveal.remove();
      return li;
    }),
  );
  list.hidden = entries.length === 0;
  setShown("recent-empty", entries.length === 0);
  setShown("recent-any", entries.length > 0);
}

// Sonner-style toast: one slot (ui/display.tsx Toaster), newest message wins, hides after a while.

const TOAST_MS = 2500;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Show `text` in the toast slot; it is also the polite live region for screen readers. */
export function toast(text: string): void {
  const el = document.querySelector<HTMLElement>("[data-toast]");
  if (!el) return;
  el.textContent = text;
  delete el.dataset.hidden;
  clearTimeout(timer);
  timer = setTimeout(() => {
    el.dataset.hidden = "";
  }, TOAST_MS);
}

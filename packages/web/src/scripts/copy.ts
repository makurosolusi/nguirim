// Copy buttons: any element with data-copy="<text>" (ui.tsx CopyButton).
const FEEDBACK_MS = 1500;

/** Clipboard API needs a secure context; self-hosted relays are often plain http on the LAN. */
async function writeText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  // execCommand is deprecated but is the only copy path outside a secure context.
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("execCommand('copy') refused");
}

/** Delegated click handler for every copy button on the page. */
export function initCopy(): void {
  const status = document.getElementById("copy-status");
  document.addEventListener("click", (e) => {
    const btn = (e.target as Element | null)?.closest<HTMLElement>("[data-copy]");
    if (!btn) return;
    writeText(btn.dataset.copy ?? "").then(
      () => {
        btn.dataset.copied = "";
        if (status) status.textContent = "Copied to clipboard";
        setTimeout(() => delete btn.dataset.copied, FEEDBACK_MS);
      },
      (err: unknown) => {
        if (status) status.textContent = "Copy failed, select the text and copy it manually";
        console.warn("copy to clipboard failed:", err);
      },
    );
  });
}

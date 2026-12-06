// WAI-ARIA tabs for every [role=tablist]: click, arrow keys, Home/End. The install tabs
// (data-detect-os) also start on the visitor's platform.

/** Best guess of the visitor's OS, matching the data-key of the install tabs. */
export function detectOs(ua: string, platform: string): "macos" | "linux" | "android" | "windows" {
  const s = `${platform} ${ua}`.toLowerCase();
  if (s.includes("android")) return "android";
  if (/\bwin/.test(s)) return "windows";
  if (s.includes("mac") || s.includes("iphone") || s.includes("ipad")) return "macos";
  return "linux";
}

function select(tabs: HTMLElement[], tab: HTMLElement, focus: boolean) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(t.getAttribute("aria-controls") ?? "");
    if (panel) panel.hidden = !on;
  }
  if (focus) tab.focus();
}

/** Wires up all tab lists on the page. */
export function initTabs(): void {
  for (const list of document.querySelectorAll<HTMLElement>("[role=tablist]")) {
    const tabs = [...list.querySelectorAll<HTMLElement>("[role=tab]")];
    list.addEventListener("click", (e) => {
      const tab = (e.target as Element).closest<HTMLElement>("[role=tab]");
      if (tab) select(tabs, tab, false);
    });
    list.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(document.activeElement as HTMLElement);
      if (i < 0) return;
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      const tab = tabs[(next + tabs.length) % tabs.length];
      if (tab) select(tabs, tab, true);
    });
    if (list.hasAttribute("data-detect-os")) {
      const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
      const os = detectOs(navigator.userAgent, nav.userAgentData?.platform ?? navigator.platform);
      const tab = tabs.find((t) => t.dataset.key === os);
      if (tab) select(tabs, tab, false);
    }
  }
}

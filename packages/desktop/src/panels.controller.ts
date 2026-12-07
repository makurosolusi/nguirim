// Desktop panels (Settings, Recent, Welcome): open/close with focus, settings form, local-network check.
import { setShown, setText } from "@nguirim/web/app/view.ts";
import type { BridgeHub } from "./bridge.hub.ts";
import type { Ipc } from "./bridge.ipc.ts";
import type { DesktopView } from "./desktop.view.ts";
import { describeProbe, PROBE_CHECKING, type ProbeStatus, probeFailed } from "./probe.status.ts";
import { revealPath } from "./receive.controller.ts";
import { clearRecent, loadRecent } from "./recent.store.ts";
import { renderRecent } from "./recent.view.ts";
import {
  type KeyValue,
  loadSettings,
  normalizeRelayUrl,
  type Settings,
  saveSettings,
} from "./settings.store.ts";

/** The desktop panels. */
export type PanelName = "settings" | "recent" | "onboarding";
const PANELS: PanelName[] = ["settings", "recent", "onboarding"];

/** Settings toggles that also tell Rust. */
const SYSTEM_TOGGLES = {
  launchAtLogin: "set_launch_at_login",
  finderAction: "set_finder_action",
} as const;

const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);

/** Wire the panels; returns open/close for the header, shortcuts and Rust `navigate`. */
export function bindPanels(o: {
  ipc: Ipc;
  hub: BridgeHub;
  view: DesktopView;
  store: KeyValue;
  ua: string;
  /** Runs when a panel closes (settings may have changed). */
  onClose?: () => void;
}) {
  let open: PanelName | null = null;
  let opener: HTMLElement | null = null;
  const settings = () => loadSettings(o.store);

  const showProbe = (s: ProbeStatus) => {
    setText("probe-title", s.title);
    setText("probe-detail", s.detail);
    for (const dot of document.querySelectorAll<HTMLElement>("[data-probe-dot]"))
      dot.dataset.state = s.state;
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-ui="probe"]')) {
      b.disabled = s.state === "checking";
      b.textContent = s.state === "idle" ? "Check" : "Check again";
    }
  };
  const probe = () => {
    showProbe(PROBE_CHECKING);
    o.hub.request(settings().relayUrl, { t: "probe" }, "probe").then(
      (ev) => showProbe(describeProbe(ev, o.ua)),
      (err: unknown) => {
        console.warn(`probe: ${String(err)}`);
        showProbe(probeFailed());
      },
    );
  };

  const fillSettings = (s: Settings) => {
    setText("download-dir", s.downloadDir || "Downloads");
    setShown("download-custom", Boolean(s.downloadDir));
    for (const box of document.querySelectorAll<HTMLInputElement>("[data-setting]")) {
      box.checked = Boolean(s[box.dataset.setting as keyof Settings]);
    }
    const relay = $<HTMLInputElement>("#relay-url");
    if (relay) relay.value = s.relayUrl;
  };

  const renderRecentNow = () => renderRecent(loadRecent(o.store), Date.now());

  /** Open `name` (null closes); `restoreFocus: false` leaves focus to whoever shows next. */
  const show = (name: PanelName | null, restoreFocus = true) => {
    const closing = Boolean(open) && !name;
    if (name && !open) opener = document.activeElement as HTMLElement | null;
    open = name;
    setShown("main", !name);
    for (const p of PANELS) setShown(`panel-${p}`, p === name);
    for (const b of document.querySelectorAll<HTMLElement>("header [data-ui]")) {
      b.setAttribute("aria-pressed", String(b.dataset.ui === name));
    }
    if (name === "settings") fillSettings(settings());
    if (name === "recent") renderRecentNow();
    if (name) $<HTMLElement>(`[data-show="panel-${name}"] [data-panel-focus]`)?.focus();
    else {
      if (restoreFocus) opener?.focus();
      opener = null;
    }
    if (closing) o.onClose?.();
  };

  // Switches save at once; system ones also tell Rust and roll back if it refuses.
  document.addEventListener("change", (e) => {
    const box = e.target as HTMLInputElement;
    const key = box.dataset?.setting as keyof Settings | undefined;
    if (!key) return;
    const on = box.checked;
    saveSettings(o.store, { [key]: on });
    const cmd = SYSTEM_TOGGLES[key as keyof typeof SYSTEM_TOGGLES];
    if (!cmd) return;
    o.ipc.invoke(cmd, { on }).catch((err: unknown) => {
      console.warn(`${cmd}: ${String(err)}`);
      box.checked = !on;
      saveSettings(o.store, { [key]: !on });
      o.view.toast("That setting could not be changed on this system.");
    });
  });

  const actions: Record<string, () => void> = {
    recent: () => show(open === "recent" ? null : "recent"),
    settings: () => show(open === "settings" ? null : "settings"),
    onboarding: () => show("onboarding"),
    "close-panel": () => show(null),
    "onboarding-done": () => {
      saveSettings(o.store, { onboarded: true });
      show(null);
    },
    probe,
    "recent-clear": () => {
      clearRecent(o.store);
      renderRecentNow();
      o.view.toast("Recent transfers cleared.");
    },
    "download-change": () => {
      o.ipc.invoke("pick_dest").then(
        (dir) => dir && fillSettings(saveSettings(o.store, { downloadDir: dir })),
        (err: unknown) => {
          console.warn(`pick_dest: ${String(err)}`);
          o.view.toast("The folder dialog could not open.");
        },
      );
    },
    "download-reset": () => fillSettings(saveSettings(o.store, { downloadDir: "" })),
    "relay-save": () => {
      const input = $<HTMLInputElement>("#relay-url");
      const url = normalizeRelayUrl(input?.value ?? "");
      const hint = $<HTMLElement>("#relay-hint");
      if (hint) hint.dataset.tone = url === null ? "error" : "muted";
      input?.setAttribute("aria-invalid", String(url === null));
      if (url === null)
        return setText(
          "relay-hint",
          "Use an https:// address like https://relay.example.com (http:// only on your own network).",
        );
      saveSettings(o.store, { relayUrl: url });
      if (input) input.value = url;
      setText(
        "relay-hint",
        url
          ? "Saved. New transfers use this relay."
          : "Saved. New transfers use the default relay.",
      );
    },
  };

  $<HTMLInputElement>("#relay-url")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") actions["relay-save"]?.();
  });
  document.addEventListener("click", (e) => {
    const target = e.target as Element | null;
    const reveal = target?.closest<HTMLElement>("[data-reveal]");
    if (reveal) {
      const path = loadRecent(o.store)[Number(reveal.dataset.index)]?.items?.[0];
      if (path) revealPath(o, path);
      return;
    }
    const ui = target?.closest<HTMLElement>("[data-ui]")?.dataset.ui;
    if (ui) actions[ui]?.();
  });

  return {
    show,
    open: () => open,
  };
}

/** Panel actions. */
export type Panels = ReturnType<typeof bindPanels>;

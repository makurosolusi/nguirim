// Keyboard shortcuts (PLAN §7): key event → action (pure), and the list the help dialog shows.

/** What a shortcut does. */
export type ShortcutAction =
  | "pick-files"
  | "pick-folder"
  | "tab-send"
  | "tab-receive"
  | "settings"
  | "copy-code"
  | "help"
  | "hide"
  | "escape";

/** The parts of a KeyboardEvent the mapping reads. */
export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Shortcuts with the ⌘ (macOS) or Ctrl key; `shift` must match exactly. */
const MOD_KEYS: { key: string; shift: boolean; action: ShortcutAction }[] = [
  { key: "o", shift: false, action: "pick-files" },
  { key: "o", shift: true, action: "pick-folder" },
  { key: "1", shift: false, action: "tab-send" },
  { key: "2", shift: false, action: "tab-receive" },
  { key: ",", shift: false, action: "settings" },
  { key: "c", shift: false, action: "copy-code" },
  { key: "/", shift: false, action: "help" },
  { key: "w", shift: false, action: "hide" },
];

/** The action for a key press, or null; `mac` picks ⌘ over Ctrl as the modifier. */
export function shortcutFor(e: KeyLike, mac: boolean): ShortcutAction | null {
  if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) return "escape";
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return null;
  const key = e.key.toLowerCase();
  return MOD_KEYS.find((k) => k.key === key && k.shift === e.shiftKey)?.action ?? null;
}

/** "mod" renders as ⌘ or Ctrl at run time; the rest are literal key caps. */
export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["mod", "O"], label: "Choose files to send" },
  { keys: ["mod", "⇧", "O"], label: "Choose a folder to send" },
  { keys: ["mod", "1"], label: "Send tab" },
  { keys: ["mod", "2"], label: "Receive tab" },
  { keys: ["mod", "C"], label: "Copy the code (while sharing it)" },
  { keys: ["Enter"], label: "Receive with the typed code" },
  { keys: ["Esc"], label: "Cancel or decline before data flows, close a panel" },
  { keys: ["mod", ","], label: "Settings" },
  { keys: ["mod", "/"], label: "This list" },
  { keys: ["mod", "W"], label: "Hide the window (nguirim keeps running)" },
];

/** True on macOS (⌘, Finder); from the user agent, which the webview reports as the OS. */
export const isMac = (ua: string) => /Mac|iPhone|iPad/.test(ua);

/** The OS name of "show this file in its folder". */
export const revealLabel = (ua: string) =>
  isMac(ua) ? "Show in Finder" : /Windows/.test(ua) ? "Show in Explorer" : "Show in folder";

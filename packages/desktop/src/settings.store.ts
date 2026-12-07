// Desktop settings in localStorage `nguirim.settings` (PLAN §7); unknown or broken values fall back to defaults.

/** Every setting the desktop app keeps. */
export interface Settings {
  /** Absolute folder for received files; "" = the OS Downloads folder. */
  downloadDir: string;
  /** Relay base URL; "" = the CLI's default relay. */
  relayUrl: string;
  /** Offline transfers on the local network (beta). */
  offline: boolean;
  launchAtLogin: boolean;
  /** "Send with nguirim" in Finder / Explorer. */
  finderAction: boolean;
  /** The first-run welcome was finished or skipped. */
  onboarded: boolean;
}

/** The storage slice the stores use (localStorage in the app, a Map in tests). */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const SETTINGS_KEY = "nguirim.settings";

/** Fresh-install values; offline stays off until the two-laptop check passes (PLAN decisions). */
export const DEFAULT_SETTINGS: Settings = {
  downloadDir: "",
  relayUrl: "",
  offline: false,
  launchAtLogin: false,
  finderAction: false,
  onboarded: false,
};

/** "" or an http(s) URL without credentials, trimmed; null when invalid. */
export function normalizeRelayUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return "";
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return s.replace(/\/+$/, "");
  } catch {
    return null; // not a URL at all: the caller shows the validation message
  }
}

const pick = <K extends keyof Settings>(raw: Record<string, unknown>, k: K): Settings[K] =>
  (typeof raw[k] === typeof DEFAULT_SETTINGS[k] ? raw[k] : DEFAULT_SETTINGS[k]) as Settings[K];

/** Read the settings; anything missing, mistyped or unparsable takes its default. */
export function loadSettings(store: KeyValue): Settings {
  let raw: Record<string, unknown> = {};
  const text = store.getItem(SETTINGS_KEY);
  if (text) {
    try {
      const v: unknown = JSON.parse(text);
      if (v && typeof v === "object") raw = v as Record<string, unknown>;
    } catch (err) {
      console.warn(`settings: ${SETTINGS_KEY} is not JSON, using defaults (${String(err)})`);
    }
  }
  const s = Object.fromEntries(
    (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).map((k) => [k, pick(raw, k)]),
  ) as unknown as Settings;
  if (normalizeRelayUrl(s.relayUrl) === null) s.relayUrl = "";
  return s;
}

/** Merge `patch` into the stored settings and return the result. */
export function saveSettings(store: KeyValue, patch: Partial<Settings>): Settings {
  const next = { ...loadSettings(store), ...patch };
  store.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

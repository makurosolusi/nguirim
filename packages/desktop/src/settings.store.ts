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

/** Hosts where plain http is acceptable: this machine and private LAN addresses. */
const LOCAL_HOST =
  /^(localhost|.+\.local|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[::1\]|\[f[cd][0-9a-f:]*\])$/i;

/**
 * "" or a relay base URL, trimmed and without a trailing slash; null when invalid. https anywhere,
 * http only for localhost / private LAN hosts; no credentials, query or fragment.
 */
export function normalizeRelayUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return "";
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null; // not a URL at all: the caller shows the validation message
  }
  if (u.username || u.password || u.search || u.hash || /[?#]/.test(s)) return null;
  if (u.protocol === "http:" ? !LOCAL_HOST.test(u.hostname) : u.protocol !== "https:") return null;
  return s.replace(/\/+$/, "");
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
    } catch {
      // Do not echo the parse error: it quotes the stored text.
      console.warn(`settings: ${SETTINGS_KEY} is not JSON, using defaults`);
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

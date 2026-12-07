// Recent transfers in localStorage `nguirim.recent` (PLAN §7): newest first, at most 20, never a code.
import type { KeyValue } from "./settings.store.ts";

/** One finished transfer as the Recent panel shows it. */
export interface RecentEntry {
  dir: "sent" | "received";
  /** What was transferred ("photo.jpg and 2 more", "Text (12 characters)"). */
  name: string;
  bytes: number;
  fileCount: number;
  /** Transport that carried it ("lan" | "ws" | "http"), "" when unknown. */
  via: string;
  /** Date.now() at the end. */
  at: number;
  /** Absolute paths of received items (for Show in Finder). */
  items?: string[];
}

export const RECENT_KEY = "nguirim.recent";
export const MAX_RECENT = 20;
/** Paths kept per entry: enough to reveal, small enough for localStorage. */
const MAX_ITEMS = 50;

/** Copy only the known fields: whatever else a caller has (a code, a link) never reaches storage. */
function clean(e: RecentEntry): RecentEntry | null {
  const ok =
    (e?.dir === "sent" || e?.dir === "received") &&
    typeof e.name === "string" &&
    Number.isFinite(e.bytes) &&
    Number.isFinite(e.fileCount) &&
    typeof e.via === "string" &&
    Number.isFinite(e.at);
  if (!ok) return null;
  const out: RecentEntry = {
    dir: e.dir,
    name: e.name,
    bytes: e.bytes,
    fileCount: e.fileCount,
    via: e.via,
    at: e.at,
  };
  const items = Array.isArray(e.items) ? e.items.filter((p) => typeof p === "string") : [];
  if (items.length) out.items = items.slice(0, MAX_ITEMS);
  return out;
}

/** The stored entries, newest first; a broken value reads as empty. */
export function loadRecent(store: KeyValue): RecentEntry[] {
  const text = store.getItem(RECENT_KEY);
  if (!text) return [];
  try {
    const v: unknown = JSON.parse(text);
    if (!Array.isArray(v)) return [];
    return v.flatMap((e) => clean(e as RecentEntry) ?? []).slice(0, MAX_RECENT);
  } catch {
    // The stored text may hold file names: log only that it was unreadable.
    console.warn(`recent: ${RECENT_KEY} is not JSON, starting empty`);
    return [];
  }
}

/** Put `entry` first, keep the newest MAX_RECENT and return the list. */
export function addRecent(store: KeyValue, entry: RecentEntry): RecentEntry[] {
  const e = clean(entry);
  const list = e ? [e, ...loadRecent(store)].slice(0, MAX_RECENT) : loadRecent(store);
  store.setItem(RECENT_KEY, JSON.stringify(list));
  return list;
}

/** Forget every entry. */
export const clearRecent = (store: KeyValue): void => store.removeItem(RECENT_KEY);

// Error code -> plain one-sentence web message. Codes mirror ErrorCode in @nguirim/shared (a test keeps them in sync).

/** Shown when the browser lacks a required API (AbortSignal.any, WebCrypto, streams). */
export const BROWSER_TOO_OLD = "This browser is too old — update your browser or use the CLI.";
/** Shown on plain http (not localhost): browsers only offer WebCrypto and Service Workers on secure pages. */
export const NEEDS_HTTPS =
  "Open this page over https:// — browsers only allow encrypted transfers on secure pages.";
/** Shown when the relay room is gone after the tab was in the background. */
export const BACKGROUND_STOPPED =
  "The transfer stopped while this tab was in the background — start again.";
/** Shown when an offer exceeds what the Blob fallback can hold. */
export const TOO_BIG_FOR_BROWSER = "This is too big for this browser — use Chrome or the CLI.";
/** Shown when a folder or archive has more entries than a zip can hold. */
export const TOO_MANY_FILES = "That is too many files for one download — use the CLI.";
/** Shown when the files are over the sender-side limit (before any room is created). */
export const TOO_LARGE_TO_SEND = "That is over 2 GiB — send it with the CLI instead.";

const GENERIC = "The transfer failed — try again.";

const COMMON: Record<string, string> = {
  ROOM_NOT_FOUND: "No transfer with that code — check it and ask the sender to send again.",
  ROOM_CLAIMED: "Someone already used this code — ask the sender to send again.",
  ROOM_EXPIRED: "Code expired — ask the sender to send again.",
  WRONG_CODE: "Wrong code — check it and ask the sender to send again.",
  INTEGRITY: "The data was damaged or tampered with in transit — send again.",
  REJECTED: "The receiver declined the transfer.",
  UNSAFE_ARCHIVE: "The received files were unsafe and were not saved.",
  TOO_LARGE: "The transfer is larger than the relay allows.",
  ROOMS_FULL: "The relay is busy — try again in a minute.",
  RATE_LIMITED: "The relay is rate limiting you — wait a minute and try again.",
  FORBIDDEN_ORIGIN: "The relay refused this page — open it from the relay's own address.",
  BUFFER_FULL: "The relay stayed full for too long — try again.",
  UNAUTHORIZED: "The relay refused this session — start again.",
  INTERNAL: "The other side hit an error and stopped — try again.",
  BAD_REQUEST: GENERIC,
  NETWORK: "Network problem talking to the other side — check your connection and try again.",
};

const SENDER: Record<string, string> = {
  ROOM_EXPIRED: "Code expired before anyone joined — start again.",
  WRONG_CODE: "Someone tried a wrong code; the transfer was cancelled for safety.",
  ROOM_NOT_FOUND: "The transfer room was closed — start again.",
};

/** Every code that has a message (for the sync test). */
export const MESSAGE_CODES = Object.keys(COMMON);

/** The one-sentence message for an error `code` as seen by `role`; unknown codes get a generic line. */
export function webMessage(code: string, role: "send" | "receive"): string {
  return (role === "send" ? SENDER[code] : undefined) ?? COMMON[code] ?? GENERIC;
}

/** An error whose message is already the sentence to show. */
export class UserError extends Error {
  override name = "UserError";
}

/** Errors that carry their own user sentence (DownloadError comes from download.service). */
const OWN_SENTENCE = new Set(["UserError", "DownloadError"]);
/** Codes that mean the room or the connection went away. */
const LOST = new Set(["NETWORK", "ROOM_NOT_FOUND", "ROOM_EXPIRED"]);

/** The sentence for any thrown error; `background` turns a lost room into BACKGROUND_STOPPED. */
export function errorSentence(err: unknown, role: "send" | "receive", background = false): string {
  const e = (err ?? {}) as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
  const causeName = (e.cause as { name?: unknown } | undefined)?.name;
  // A mistyped code: the parser's own sentence ("Unknown word 'x' — did you mean …?") helps most.
  if (OWN_SENTENCE.has(String(e.name)) || e.message === TOO_MANY_FILES || causeName === "CodeError")
    return String(e.message);
  const code = typeof e.code === "string" ? e.code : "";
  if (background && LOST.has(code)) return BACKGROUND_STOPPED;
  return webMessage(code, role);
}

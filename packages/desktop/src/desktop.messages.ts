// Desktop sentences: the web's one-sentence messages where they fit, the bridge's own text where they don't.
import { webMessage } from "@nguirim/web/app/messages.ts";

/** The bridge speaks another protocol version than this UI. */
export const REINSTALL = "This copy of nguirim is mixed up — reinstall nguirim.";
/** The bridge process ended without `done` or an error. */
export const STOPPED = "nguirim stopped unexpectedly — try again.";
/** No relay and offline transfers off (PLAN §3). */
export const NO_INTERNET =
  "No internet. Both devices need internet, or turn on offline transfers in Settings.";
/** The sidecar could not be started at all. */
export const CANT_START = "nguirim could not start the transfer — reinstall nguirim.";
/** Text over the bridge's 1 MiB limit. */
export const TEXT_TOO_LONG = "That text is over 1 MiB — save it to a file and send the file.";

/** Codes whose web sentence is about the relay or pairing and reads the same on the desktop. */
const WEB_CODES = new Set([
  "ROOM_NOT_FOUND",
  "ROOM_CLAIMED",
  "ROOM_EXPIRED",
  "WRONG_CODE",
  "INTEGRITY",
  "REJECTED",
  "UNSAFE_ARCHIVE",
  "ROOMS_FULL",
  "RATE_LIMITED",
  "BUFFER_FULL",
  "UNAUTHORIZED",
  "INTERNAL",
]);

/**
 * The sentence for a bridge error: the web's for relay and pairing codes, the no-internet line
 * for NETWORK with offline off, otherwise the bridge's own message (disk space, bad paths, …).
 */
export function bridgeSentence(
  err: { code: string; message: string },
  role: "send" | "receive",
  offline: boolean,
): string {
  if (WEB_CODES.has(err.code)) return webMessage(err.code, role);
  if (err.code === "NETWORK" && !offline) return NO_INTERNET;
  return err.message || webMessage(err.code, role);
}

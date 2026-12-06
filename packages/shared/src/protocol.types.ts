/** Message and error types of protocol v1 (PLAN §2.3, §2.6). */

export type Side = "s" | "r";

// Mailbox plain messages. Binary fields are base64.
export interface PakeMessage {
  t: "pake";
  /** Sender only: 16 random bytes. */
  sid?: string;
  /** 32-byte CPace public point. */
  y: string;
}
export interface ConfirmMessage {
  t: "confirm";
  /** 32-byte HMAC. */
  mac: string;
}
export interface AbortMessage {
  t: "abort";
  code: ErrorCode;
}
export interface SealedMessage {
  t: "sealed";
  seq: number;
  /** AES-GCM ciphertext of a ControlMessage. */
  ct: string;
}
export type MailboxMessage = PakeMessage | ConfirmMessage | AbortMessage | SealedMessage;

// Sealed control messages (inside SealedMessage.ct).
export interface OfferMessage {
  t: "offer";
  kind: "files" | "text";
  name: string;
  fileCount: number;
  bytes: number;
  /** Display-only content size (sum of file sizes); absent from older senders. */
  size?: number | undefined;
  wireBytes: number;
}
export interface AcceptMessage {
  t: "accept";
}
export interface RejectMessage {
  t: "reject";
}
export interface LanHintsMessage {
  t: "lan-hints";
  addrs: { host: string; port: number }[];
}
export interface TransportMessage {
  t: "transport";
  via: "lan" | "ws" | "http";
}
export interface DoneMessage {
  t: "done";
  ok: boolean;
  code?: ErrorCode;
}
export type ControlMessage =
  | OfferMessage
  | AcceptMessage
  | RejectMessage
  | LanHintsMessage
  | TransportMessage
  | DoneMessage;

export const ErrorCode = {
  BAD_REQUEST: "BAD_REQUEST",
  UNAUTHORIZED: "UNAUTHORIZED",
  ROOM_NOT_FOUND: "ROOM_NOT_FOUND",
  ROOM_EXPIRED: "ROOM_EXPIRED",
  ROOM_CLAIMED: "ROOM_CLAIMED",
  TOO_LARGE: "TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
  BUFFER_FULL: "BUFFER_FULL",
  ROOMS_FULL: "ROOMS_FULL",
  FORBIDDEN_ORIGIN: "FORBIDDEN_ORIGIN",
  WRONG_CODE: "WRONG_CODE",
  INTEGRITY: "INTEGRITY",
  REJECTED: "REJECTED",
  UNSAFE_ARCHIVE: "UNSAFE_ARCHIVE",
  // Not in PLAN §2.6: catch-all for the server error mapper (unexpected failures).
  INTERNAL: "INTERNAL",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Process exit code for network failures and timeouts (no ErrorCode of their own). */
export const EXIT_NETWORK = 6;

/** HTTP status (null = never sent over HTTP) and CLI exit code per error. */
export const ERROR_INFO: Record<ErrorCode, { http: number | null; exit: number }> = {
  BAD_REQUEST: { http: 400, exit: 2 },
  UNAUTHORIZED: { http: 401, exit: 1 },
  ROOM_NOT_FOUND: { http: 404, exit: 1 },
  ROOM_EXPIRED: { http: 410, exit: 1 },
  ROOM_CLAIMED: { http: 409, exit: 1 },
  TOO_LARGE: { http: 413, exit: 1 },
  RATE_LIMITED: { http: 429, exit: EXIT_NETWORK },
  BUFFER_FULL: { http: 429, exit: EXIT_NETWORK },
  ROOMS_FULL: { http: 503, exit: EXIT_NETWORK },
  FORBIDDEN_ORIGIN: { http: 403, exit: 1 },
  WRONG_CODE: { http: null, exit: 3 },
  INTEGRITY: { http: null, exit: 4 },
  REJECTED: { http: null, exit: 5 },
  UNSAFE_ARCHIVE: { http: null, exit: 7 },
  INTERNAL: { http: 500, exit: 1 },
};

/** JSON body of every HTTP error response. */
export interface HttpErrorBody {
  error: ErrorCode;
  message: string;
}

/** Optional JSON body of `DELETE /v1/rooms/:np` from the sender: how the transfer ended. */
export type SenderReport =
  | { ok: false }
  | {
      ok: true;
      kind: "files" | "text";
      via: "lan" | "ws" | "http";
      /** Plaintext size the sender knows (offer.bytes). */
      bytes: number;
      durationMs: number;
    };

/** Largest `bytes` a sender report may claim (1 TiB). */
export const REPORT_MAX_BYTES = 2 ** 40;
/** Longest `durationMs` a sender report may claim (7 days). */
export const REPORT_MAX_DURATION_MS = 7 * 24 * 3600 * 1000;

/** Body of `GET /v1/stats`: aggregate relay counters, no per-transfer data. */
export interface StatsResponse {
  since: string;
  uptimeSec: number;
  visitors: { total: number; today: number };
  pageViews: { total: number; today: number };
  transfers: { total: number; today: number; files: number; text: number; failed: number };
  transport: { lan: number; ws: number; http: number };
  bytes: { total: number; today: number; lan: number; relay: number };
  speed: { avgBps: number; maxBps: number };
  wrongCodesBlocked: number;
  activeRooms: number;
}

import { ErrorCode } from "@nguirim/shared";

/** ErrorCode of a failed transfer; "NETWORK" covers network failures and timeouts (exit 6). */
export type TransferErrorCode = ErrorCode | "NETWORK";

/** Which side of the transfer sees the error; some messages differ per side. */
export type Role = "send" | "receive";

/** A transfer failure with a code for the exit status and a one-sentence message with the fix. */
export class TransferError extends Error {
  override name = "TransferError";
  constructor(
    readonly code: TransferErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

const MESSAGES: Partial<Record<TransferErrorCode, string>> = {
  [ErrorCode.ROOM_NOT_FOUND]:
    "No transfer with that code — check it and ask the sender to send again.",
  [ErrorCode.ROOM_CLAIMED]: "Someone already used this code — ask the sender to send again.",
  [ErrorCode.ROOM_EXPIRED]: "Code expired — ask the sender to run send again.",
  [ErrorCode.WRONG_CODE]: "Wrong code — check it and ask the sender to send again.",
  [ErrorCode.INTEGRITY]: "The data was damaged or tampered with in transit — send again.",
  [ErrorCode.REJECTED]: "The receiver declined the transfer.",
  [ErrorCode.UNSAFE_ARCHIVE]: "The received archive was unsafe and was not extracted.",
  [ErrorCode.TOO_LARGE]: "The transfer is larger than the relay allows.",
  [ErrorCode.ROOMS_FULL]: "The relay is busy — try again in a minute.",
  [ErrorCode.RATE_LIMITED]: "The relay is rate limiting you — wait a minute and try again.",
  [ErrorCode.FORBIDDEN_ORIGIN]: "The relay refused this request because of its Origin header.",
  [ErrorCode.BUFFER_FULL]: "The relay stayed full for too long — try again.",
  [ErrorCode.UNAUTHORIZED]: "The relay refused this session — send again.",
  [ErrorCode.INTERNAL]: "The other side hit an error and stopped — try again.",
  NETWORK: "Network problem talking to the other side — check your connection and try again.",
};

const SENDER_MESSAGES: Partial<Record<TransferErrorCode, string>> = {
  [ErrorCode.ROOM_EXPIRED]: "Code expired before anyone joined — run send again.",
  [ErrorCode.WRONG_CODE]: "Someone tried a wrong code; the transfer was cancelled for safety.",
  [ErrorCode.ROOM_NOT_FOUND]: "The transfer room was closed — run send again.",
};

/** Build a TransferError with the standard user message for `code` and `role`. */
export function transferError(code: TransferErrorCode, role: Role, cause?: unknown): TransferError {
  const message =
    (role === "send" ? SENDER_MESSAGES[code] : undefined) ??
    MESSAGES[code] ??
    "The transfer failed — try again.";
  return new TransferError(code, message, cause === undefined ? undefined : { cause });
}

/** Network failure with context about the operation that failed (kept as the cause). */
export function networkError(operation: string, cause?: unknown): TransferError {
  return new TransferError("NETWORK", MESSAGES.NETWORK as string, {
    cause: new Error(`${operation} failed`, { cause }),
  });
}

/** True when `code` is a known protocol ErrorCode (used to validate peer-supplied codes). */
export const isErrorCode = (code: unknown): code is ErrorCode =>
  typeof code === "string" && Object.hasOwn(ErrorCode, code);

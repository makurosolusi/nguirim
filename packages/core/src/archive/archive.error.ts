import { ErrorCode } from "@nguirim/shared";

/** Typed archive failure carrying a protocol ErrorCode. */
export class ArchiveError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ArchiveError";
    this.code = code;
  }
}

/** Wraps an error raised by the source stream itself (e.g. an integrity failure upstream). */
export class SourceStreamError extends Error {
  constructor(cause: unknown) {
    super("archive source stream failed", { cause });
    this.name = "SourceStreamError";
  }
}

/** Builds an UNSAFE_ARCHIVE error. */
export function unsafe(message: string, options?: ErrorOptions): ArchiveError {
  return new ArchiveError(ErrorCode.UNSAFE_ARCHIVE, message, options);
}

import { ErrorCode } from "@nguirim/shared";

/** Authenticated data failed to verify (bad tag, replay, gap, truncation, mismatch). */
export class IntegrityError extends Error {
  readonly code = ErrorCode.INTEGRITY;
  override name = "IntegrityError";
}

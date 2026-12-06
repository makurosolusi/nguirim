import { REPORT_MAX_BYTES, REPORT_MAX_DURATION_MS, type SenderReport } from "@nguirim/shared";

const isInt = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max;

/** Validates a sender report body; null when it is not a well-formed report. */
export function parseSenderReport(body: unknown): SenderReport | null {
  if (typeof body !== "object" || body === null) return null;
  const r = body as Record<string, unknown>;
  if (r.ok === false) return { ok: false };
  if (r.ok !== true) return null;
  const { kind, via, bytes, durationMs } = r;
  if (kind !== "files" && kind !== "text") return null;
  if (via !== "lan" && via !== "ws" && via !== "http") return null;
  if (!isInt(bytes, REPORT_MAX_BYTES) || !isInt(durationMs, REPORT_MAX_DURATION_MS)) return null;
  return { ok: true, kind, via, bytes, durationMs };
}

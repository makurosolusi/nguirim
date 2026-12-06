import { ErrorCode } from "@nguirim/shared";
import { ApiError } from "./api.http.ts";

const V1_PREFIX = "/v1/";

/** First value of a possibly comma-joined proxy header, lowercased. */
function first(value: string | null): string | undefined {
  return value?.split(",")[0]?.trim().toLowerCase() || undefined;
}

/**
 * Throws 403 FORBIDDEN_ORIGIN for a /v1 request whose `Origin` header is not the relay's own
 * origin or in `allowed`. Requests without `Origin` (CLI, curl) pass; `Origin: null` is refused.
 */
export function originGuard(request: Request, allowed: string[]): void {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(V1_PREFIX)) return;
  const origin = request.headers.get("origin")?.trim().toLowerCase();
  if (origin === undefined) return;
  const host =
    first(request.headers.get("x-forwarded-host")) ??
    first(request.headers.get("host")) ??
    url.host;
  const proto = first(request.headers.get("x-forwarded-proto"));
  // Without X-Forwarded-Proto the scheme is unknown behind a TLS-terminating proxy: accept either.
  const own = proto
    ? [`${proto}://${host}`]
    : [`http://${host}`, `https://${host}`, `${url.protocol}//${url.host}`];
  if (host !== undefined && own.includes(origin)) return;
  if (allowed.includes(origin)) return;
  throw new ApiError(ErrorCode.FORBIDDEN_ORIGIN, "Cross-site requests are not allowed.");
}

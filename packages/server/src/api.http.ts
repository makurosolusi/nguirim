import { ERROR_INFO, ErrorCode, WS_BEARER_PREFIX, WS_SUBPROTOCOL } from "@nguirim/shared";

/** An error that maps to a one-sentence JSON body and the HTTP status of its ErrorCode. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly headers: Record<string, string> = {},
    readonly status: number = ERROR_INFO[code].http ?? 400,
  ) {
    super(message);
  }
}

/** Builds the `{ error, message }` JSON response used for every HTTP failure. */
export function errorResponse(err: ApiError): Response {
  return Response.json(
    { error: err.code, message: err.message },
    { status: err.status, headers: { "cache-control": "no-store", ...err.headers } },
  );
}

/** Reads the request body, rejecting with 413 TOO_LARGE when it exceeds `max` bytes. */
export async function readCapped(request: Request, max: number): Promise<Uint8Array> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  const tooLarge = new ApiError(ErrorCode.TOO_LARGE, `That request is larger than ${max} bytes.`);
  if (declared > max) throw tooLarge;
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > max) throw tooLarge;
  return body;
}

/** Extracts the token from an `Authorization: Bearer` header value. */
export function bearer(header: string | null | undefined): string | undefined {
  return header?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

/** Parses a non-negative integer from a path or query string, or throws 400. */
export function parseIndex(raw: string | undefined, what: string): number {
  if (raw === undefined || !/^\d{1,15}$/.test(raw)) {
    throw new ApiError(ErrorCode.BAD_REQUEST, `${what} must be a non-negative whole number.`);
  }
  return Number(raw);
}

/**
 * Auth value for a WebSocket upgrade: the Authorization header, else the token carried as
 * `bearer.<token>` in Sec-WebSocket-Protocol (returned as a `Bearer <token>` header value).
 * Throws 400 when subprotocols are offered but `nguirim.v1` is not among them.
 */
export function wsAuthorization(headers: Headers): {
  authorization: string | null;
  offered: boolean;
} {
  const offered = (headers.get("sec-websocket-protocol") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (offered.length > 0 && !offered.includes(WS_SUBPROTOCOL)) {
    throw new ApiError(ErrorCode.BAD_REQUEST, `Offer the ${WS_SUBPROTOCOL} WebSocket subprotocol.`);
  }
  const token = offered.find((p) => p.startsWith(WS_BEARER_PREFIX))?.slice(WS_BEARER_PREFIX.length);
  const header = headers.get("authorization");
  return {
    authorization: header ?? (token ? `Bearer ${token}` : null),
    offered: offered.length > 0,
  };
}

/** Wire-format sizes, timeouts and limits of protocol v1 (PLAN §2.4–2.6). */

const KiB = 1024;
const MiB = 1024 * KiB;
const GiB = 1024 * MiB;

export const PROTOCOL_VERSION = 1;
export const PROTOCOL_NAME = "nguirim-v1";

// Data stream
export const RECORD_SIZE = 64 * KiB;
export const HEADER_SIZE = 52;
export const AEAD_TAG_SIZE = 16;
export const HEADER_MAGIC = "NGRM";

// Transfer framing
export const CHUNK_SIZE = 4 * MiB;
export const WS_FRAME_SIZE = 1 * MiB;
export const WS_ACK_WINDOW = 8 * MiB;
export const WS_SERVER_CAP = 16 * MiB;
export const MAX_MAILBOX_MESSAGE = 64 * KiB;
export const MAX_TRANSFER_BYTES = 2 * GiB;

// Timeouts (seconds unless the name says ms)
export const MAILBOX_POLL_S = 25;
export const SERVER_IDLE_TIMEOUT_S = 30;
export const PAIRING_TTL_S = 600;
export const ROOM_IDLE_TTL_S = 120;
export const REQUEST_TIMEOUT_MS = 60_000;
export const WS_PING_MS = 20_000;
export const LAN_PROBE_MS = 1500;
export const LAN_HANDSHAKE_MS = 2000;

// Rate limits per IP (/64 for IPv6), requests per minute
export const RATE_CREATE_PER_MIN = 60;
export const RATE_JOIN_PER_MIN = 120;

// WebSocket auth for browsers (no custom headers): `Sec-WebSocket-Protocol: nguirim.v1, bearer.<token>`
export const WS_SUBPROTOCOL = "nguirim.v1";
export const WS_BEARER_PREFIX = "bearer.";

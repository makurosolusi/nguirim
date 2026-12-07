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

// Offline rendezvous on the local network (desktop beta, docs/protocol.md §11)
export const OFFLINE_PORT = 45678;
export const OFFLINE_GROUP = "239.255.77.77";
/** Receiver: queries at 0/500/1000 ms, replies collected for this long. */
export const OFFLINE_DISCOVERY_MS = 1500;
export const OFFLINE_QUERY_INTERVAL_MS = 500;
/** Sender: how long it listens for an existing sender before keeping its first word. */
export const OFFLINE_PRECHECK_MS = 300;
/** Discovery datagrams larger than this are ignored. */
export const OFFLINE_MAX_PACKET = 512;
/** Connections still in PAKE that the sender keeps at once; more are dropped. */
export const OFFLINE_MAX_PENDING = 8;
/** A connection that has not finished PAKE in this time is dropped (not counted as a wrong code). */
export const OFFLINE_PAKE_IDLE_MS = 5000;
/** Wrong codes per code (sender total, receiver total) before it is given up. */
export const OFFLINE_MAX_FAILURES = 3;
/** With offline on, a relay that has not answered in this time counts as unreachable. */
export const OFFLINE_RELAY_TIMEOUT_MS = 4000;
/** Receiver: all offline candidates (connect + PAKE each) must pair within this, then the relay. */
export const OFFLINE_RECEIVE_DEADLINE_MS = 10_000;

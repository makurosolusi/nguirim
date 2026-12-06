import {
  MAILBOX_POLL_S,
  MAX_TRANSFER_BYTES,
  PAIRING_TTL_S,
  RATE_CREATE_PER_MIN,
  RATE_JOIN_PER_MIN,
  ROOM_IDLE_TTL_S,
} from "@nguirim/shared";

const MiB = 1024 * 1024;
const DEFAULT_PORT = 8080;
const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_ROOM_BUFFER_CHUNKS = 4;
const DEFAULT_RELAY_BUDGET_BYTES = 256 * MiB;
const DEFAULT_STATS_FILE = "nguirim-stats.json";

/** Runtime settings of the relay; every field comes from an optional env var. */
export interface ServerConfig {
  port: number;
  host: string;
  pairingTtlS: number;
  roomIdleTtlS: number;
  mailboxPollS: number;
  maxTransferBytes: number;
  roomBufferChunks: number;
  relayBufferBudgetBytes: number;
  /** Trust CF-Connecting-IP even when the TCP peer is not loopback. */
  trustCfHeader: boolean;
  rateCreatePerMin: number;
  rateJoinPerMin: number;
  /** Extra browser origins allowed on /v1 besides the relay's own (exact match, e.g. https://app.example). */
  allowedOrigins: string[];
  /** JSON file the aggregate stats counters persist to. */
  statsFile: string;
}

type Env = Record<string, string | undefined>;

function num(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Environment variable ${name} must be a non-negative number, got "${raw}".`);
  }
  return value;
}

/** Reads the config from env vars, falling back to the zero-config defaults. */
export function loadConfig(env: Env = process.env): ServerConfig {
  return {
    port: num(env, "PORT", DEFAULT_PORT),
    host: env.HOST || DEFAULT_HOST,
    pairingTtlS: num(env, "PAIRING_TTL_S", PAIRING_TTL_S),
    roomIdleTtlS: num(env, "ROOM_IDLE_TTL_S", ROOM_IDLE_TTL_S),
    mailboxPollS: num(env, "MAILBOX_POLL_S", MAILBOX_POLL_S),
    maxTransferBytes: num(env, "MAX_TRANSFER_BYTES", MAX_TRANSFER_BYTES),
    roomBufferChunks: num(env, "ROOM_BUFFER_CHUNKS", DEFAULT_ROOM_BUFFER_CHUNKS),
    relayBufferBudgetBytes: num(env, "RELAY_BUFFER_BUDGET_BYTES", DEFAULT_RELAY_BUDGET_BYTES),
    trustCfHeader: env.TRUST_CF_HEADER === "1",
    rateCreatePerMin: num(env, "RATE_CREATE_PER_MIN", RATE_CREATE_PER_MIN),
    rateJoinPerMin: num(env, "RATE_JOIN_PER_MIN", RATE_JOIN_PER_MIN),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim().toLowerCase())
      .filter(Boolean),
    statsFile: env.STATS_FILE || DEFAULT_STATS_FILE,
  };
}

import { timingSafeEqual } from "node:crypto";
import { ErrorCode, type Side, WORDLIST } from "@nguirim/shared";
import { ApiError, bearer } from "./api.http.ts";
import { Mailbox } from "./mailbox.service.ts";
import type { Clock } from "./ratelimit.service.ts";
import { ChunkBuffer, RelayBudget } from "./relay-buffer.service.ts";
import type { ServerConfig } from "./server.config.ts";
import { StatsStore } from "./stats.store.ts";

const TOKEN_BYTES = 32;
const WS_CLOSE_ROOM_GONE = 4410;

export type PipeFrame = string | Uint8Array;

/** The slice of Bun's ServerWebSocket the pipe uses. */
export interface PipeSocket {
  send(frame: PipeFrame): unknown;
  close(code: number, reason: string): void;
  getBufferedAmount(): number;
}

/** WebSocket pipe state of a room: current socket per side and frames waiting for an absent peer. */
export interface PipeState {
  sockets: Record<Side, PipeSocket | null>;
  /** Frames addressed to a side that has no socket yet. */
  queue: Record<Side, PipeFrame[]>;
  queuedBytes: Record<Side, number>;
}

export interface Room {
  nameplate: string;
  tokens: Record<Side, string | null>;
  createdAt: number;
  lastSeen: number;
  mailbox: Mailbox;
  relay: ChunkBuffer;
  pipe: PipeState;
  /** A DELETE already settled this room's stats (once per room). */
  reported: boolean;
  /** A plain WRONG_CODE abort was already counted for this room. */
  wrongCodeSeen: boolean;
}

function newToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))).toString("base64url");
}

function sameToken(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** In-memory rooms: nameplate allocation, tokens, TTL expiry and teardown. */
export class RoomStore {
  private rooms = new Map<string, Room>();
  private budget: RelayBudget;

  constructor(
    private cfg: ServerConfig,
    private now: Clock = Date.now,
    private stats: StatsStore = new StatsStore(now),
  ) {
    this.budget = new RelayBudget(cfg.relayBufferBudgetBytes);
  }

  get size(): number {
    return this.rooms.size;
  }

  /** Bytes currently held in relay chunk buffers across all rooms. */
  get relayBytesUsed(): number {
    return this.budget.used;
  }

  /** Opens a room on a free wordlist word and returns the sender token. */
  create(): { nameplate: string; token: string; expiresAt: number } {
    const free = WORDLIST.filter((w) => !this.rooms.has(w));
    const pick = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
    const nameplate = free[pick % free.length];
    if (nameplate === undefined) {
      throw new ApiError(ErrorCode.ROOMS_FULL, "The relay is busy — try again in a minute.");
    }
    const t = this.now();
    const token = newToken();
    this.rooms.set(nameplate, {
      nameplate,
      tokens: { s: token, r: null },
      createdAt: t,
      lastSeen: t,
      mailbox: new Mailbox(),
      relay: new ChunkBuffer(this.budget, this.cfg.roomBufferChunks, this.cfg.maxTransferBytes),
      pipe: {
        sockets: { s: null, r: null },
        queue: { s: [], r: [] },
        queuedBytes: { s: 0, r: 0 },
      },
      reported: false,
      wrongCodeSeen: false,
    });
    return { nameplate, token, expiresAt: t + this.cfg.pairingTtlS * 1000 };
  }

  /** Gives the receiver token to the first joiner; later joins get 409. */
  join(nameplate: string): string {
    const room = this.get(nameplate);
    if (room.tokens.r) {
      throw new ApiError(
        ErrorCode.ROOM_CLAIMED,
        "Someone already joined this code — ask the sender to start again.",
      );
    }
    room.tokens.r = newToken();
    room.lastSeen = this.now();
    return room.tokens.r;
  }

  /** Finds the room and the caller's side from a Bearer header and refreshes liveness. */
  authenticate(nameplate: string, authorization: string | null | undefined) {
    const room = this.get(nameplate);
    const presented = bearer(authorization);
    if (!presented)
      throw new ApiError(
        ErrorCode.UNAUTHORIZED,
        "Missing token — send it as Authorization: Bearer.",
      );
    const side: Side | null =
      room.tokens.s && sameToken(room.tokens.s, presented)
        ? "s"
        : room.tokens.r && sameToken(room.tokens.r, presented)
          ? "r"
          : null;
    if (!side) throw new ApiError(ErrorCode.UNAUTHORIZED, "That token is not valid for this room.");
    room.lastSeen = this.now();
    return { room, side };
  }

  /** Refreshes the idle timer of a room (used by WebSocket traffic). */
  touch(room: Room): void {
    room.lastSeen = this.now();
  }

  /** Frees everything a room holds: waiters, chunks, sockets. */
  remove(nameplate: string): void {
    const room = this.rooms.get(nameplate);
    if (!room) return;
    this.rooms.delete(nameplate);
    room.mailbox.close();
    room.relay.release();
    this.release(room.pipe.queuedBytes.s + room.pipe.queuedBytes.r);
    for (const ws of Object.values(room.pipe.sockets)) ws?.close(WS_CLOSE_ROOM_GONE, "room closed");
  }

  /** Removes every expired room. */
  sweep(): void {
    for (const room of [...this.rooms.values()]) {
      if (this.isExpired(room)) this.expire(room);
    }
  }

  /** Reserves `bytes` of the global relay budget for WS frames queued for an absent peer. */
  reserve(bytes: number): boolean {
    if (this.budget.used + bytes > this.budget.limit) return false;
    this.budget.used += bytes;
    return true;
  }

  /** Returns bytes taken with `reserve` to the global relay budget. */
  release(bytes: number): void {
    this.budget.used -= bytes;
  }

  private get(nameplate: string): Room {
    const room = this.rooms.get(nameplate.toLowerCase());
    if (!room)
      throw new ApiError(
        ErrorCode.ROOM_NOT_FOUND,
        "No room with that code — check it and try again.",
      );
    if (this.isExpired(room)) {
      this.expire(room);
      throw new ApiError(
        ErrorCode.ROOM_EXPIRED,
        "Code expired — ask the sender to run send again.",
      );
    }
    return room;
  }

  /** Removes an expired room; one that was joined but never reported counts as a failed transfer. */
  private expire(room: Room): void {
    if (room.tokens.r && !room.reported && !room.wrongCodeSeen) this.stats.transferFailed();
    this.remove(room.nameplate);
  }

  private isExpired(room: Room): boolean {
    const t = this.now();
    if (!room.tokens.r && t - room.createdAt > this.cfg.pairingTtlS * 1000) return true;
    const connected = room.pipe.sockets.s || room.pipe.sockets.r;
    return !connected && t - room.lastSeen > this.cfg.roomIdleTtlS * 1000;
  }
}

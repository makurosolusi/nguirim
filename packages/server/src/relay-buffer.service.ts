import { CHUNK_SIZE, ErrorCode } from "@nguirim/shared";
import { ApiError } from "./api.http.ts";

/** Server-wide cap on bytes held in chunk buffers. */
export class RelayBudget {
  used = 0;
  constructor(readonly limit: number) {}
}

/** Bounded, idempotent chunk store of one room; chunks below the receiver's cursor are freed. */
export class ChunkBuffer {
  private chunks = new Map<number, Uint8Array>();
  private freedBelow = 0;
  private uploaded = 0;

  constructor(
    private budget: RelayBudget,
    private maxChunks: number,
    private maxTransferBytes: number,
  ) {}

  /** Checks that a chunk of `size` bytes fits; "duplicate" if already uploaded. Throws 413 / 429. */
  admit(i: number, size: number): "ok" | "duplicate" {
    if (this.chunks.has(i) || i < this.freedBelow) return "duplicate";
    if (size > CHUNK_SIZE || this.uploaded + size > this.maxTransferBytes) {
      throw new ApiError(ErrorCode.TOO_LARGE, "That upload is larger than this relay allows.");
    }
    if (this.chunks.size >= this.maxChunks || this.budget.used + size > this.budget.limit) {
      throw new ApiError(
        ErrorCode.BUFFER_FULL,
        "The relay buffer is full — wait a moment and retry.",
        { "retry-after": "1" },
      );
    }
    return "ok";
  }

  /** Stores chunk `i`; returns "duplicate" when it was already uploaded. Throws 413 / 429. */
  put(i: number, data: Uint8Array): "created" | "duplicate" {
    if (this.admit(i, data.length) === "duplicate") return "duplicate";
    this.chunks.set(i, data);
    this.budget.used += data.length;
    this.uploaded += data.length;
    return "created";
  }

  /** Frees everything below `i` (also when `i` is pending: asking for `i` proves the receiver has all before it), then returns chunk `i`; "pending" if not uploaded yet, "gone" if freed. */
  take(i: number): Uint8Array | "pending" | "gone" {
    if (i < this.freedBelow) return "gone";
    for (const [index, data] of this.chunks) {
      if (index < i) {
        this.chunks.delete(index);
        this.budget.used -= data.length;
      }
    }
    this.freedBelow = i;
    return this.chunks.get(i) ?? "pending";
  }

  /** Frees every held chunk back to the global budget. */
  release(): void {
    for (const data of this.chunks.values()) this.budget.used -= data.length;
    this.chunks.clear();
  }
}

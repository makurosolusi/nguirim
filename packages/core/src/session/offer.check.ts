/** The offer as shown to the receiver, and validation of the peer's offer and LAN hints. */

import {
  type ControlMessage,
  ErrorCode,
  type LanHintsMessage,
  MAX_TRANSFER_BYTES,
  type OfferMessage,
} from "@nguirim/shared";
import { wireBytes } from "../crypto/stream-aead.service.ts";
import { transferError } from "../transport/transfer.error.ts";
import type { LanHint } from "../transport/transport.env.ts";

const MAX_LAN_HINTS = 32;
const MAX_PORT = 65_535;

/** What is being sent, as shown to the receiver. */
export interface OfferInfo {
  kind: "files" | "text";
  name: string;
  fileCount: number;
  bytes: number;
  /** Display-only content size; `bytes` stays the integrity/stream length. */
  size?: number | undefined;
}

/** Validate the sender's offer; anything malformed is an integrity failure. */
export function checkOffer(m: ControlMessage): OfferMessage {
  const o = m as Partial<OfferMessage>;
  const ok =
    m.t === "offer" &&
    (o.kind === "files" || o.kind === "text") &&
    typeof o.name === "string" &&
    Number.isSafeInteger(o.fileCount) &&
    (o.fileCount ?? -1) >= 0 &&
    Number.isSafeInteger(o.bytes) &&
    (o.bytes ?? -1) >= 0 &&
    (o.bytes ?? 0) <= MAX_TRANSFER_BYTES &&
    (o.size === undefined || (Number.isSafeInteger(o.size) && (o.size ?? -1) >= 0)) &&
    o.wireBytes === Number(wireBytes(BigInt(o.bytes ?? 0)));
  if (!ok) throw transferError(ErrorCode.INTEGRITY, "receive", new Error("malformed offer"));
  return m as OfferMessage;
}

/** Validate the sender's LAN hints (at most 32, valid ports); copies only host and port. */
export function checkHints(m: ControlMessage): LanHint[] {
  const addrs = (m as Partial<LanHintsMessage>).addrs;
  const ok =
    m.t === "lan-hints" &&
    Array.isArray(addrs) &&
    addrs.length <= MAX_LAN_HINTS &&
    addrs.every(
      (a) =>
        typeof a?.host === "string" && Number.isInteger(a.port) && a.port > 0 && a.port <= MAX_PORT,
    );
  if (!ok) throw transferError(ErrorCode.INTEGRITY, "receive", new Error("malformed lan-hints"));
  return (addrs as LanHint[]).map(({ host, port }) => ({ host, port }));
}

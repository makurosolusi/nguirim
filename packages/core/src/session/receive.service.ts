/** Receiver side of the transfer API: code → PAKE → verified offer → accept/reject → plaintext. */

import { CodeError, ErrorCode, type OfferMessage, parseCode } from "@nguirim/shared";
import { IntegrityError } from "../crypto/integrity.error.ts";
import { createOpenStream } from "../crypto/stream-aead.service.ts";
import { receiveOverChannel } from "../transport/channel.service.ts";
import { receiverPake, type Session } from "../transport/handshake.service.ts";
import { joinRoom } from "../transport/mailbox.client.ts";
import { isErrorCode, TransferError, transferError } from "../transport/transfer.error.ts";
import type { LanHint, TransportEnv } from "../transport/transport.env.ts";
import { checkHints, checkOffer, type OfferInfo } from "./offer.check.ts";
import { ignore, progress, type TransferEvent } from "./progress.stream.ts";

/** Options of `startReceive`. */
export interface ReceiveOptions {
  server: URL;
  env: TransportEnv;
  code: string;
  onEvent?: (e: TransferEvent) => void;
  signal?: AbortSignal;
  /** Replaces the relay join + PAKE (e.g. an offline mailbox); default `relayReceiveRendezvous`. */
  rendezvous?: (code: ParsedCode, opts: ReceiveOptions) => Promise<Session>;
}

/** A parsed transfer code. */
export type ParsedCode = { nameplate: string; password: string };

/** Default rendezvous: join the relay room and run PAKE; the room is closed if PAKE fails. */
export async function relayReceiveRendezvous(
  code: ParsedCode,
  opts: ReceiveOptions,
): Promise<Session> {
  const room = await joinRoom(opts.server, code.nameplate, opts.signal);
  try {
    return await receiverPake(room, code.password);
  } catch (err) {
    room.close();
    throw err;
  }
}

/** Map a sink or stream failure to what the receiver throws; keeps unknown errors as they are. */
function receiveFailure(err: unknown): unknown {
  // After PAKE a vanished room means the sender quit (Ctrl-C deletes it), not a bad code.
  if (err instanceof TransferError && /^ROOM_(NOT_FOUND|EXPIRED)$/.test(err.code))
    return new TransferError("NETWORK", "The sender stopped the transfer.", { cause: err });
  if (err instanceof IntegrityError) return transferError(ErrorCode.INTEGRITY, "receive", err);
  return err;
}

/** Joins, runs PAKE and returns the verified offer; nothing is transferred until accept(). */
export async function startReceive(opts: ReceiveOptions) {
  const emit = opts.onEvent ?? ignore;
  let code: ParsedCode;
  try {
    code = parseCode(opts.code);
  } catch (err) {
    if (err instanceof CodeError)
      throw new TransferError(ErrorCode.BAD_REQUEST, err.message, { cause: err });
    throw err;
  }
  const s = await (opts.rendezvous ?? relayReceiveRendezvous)(code, opts);
  const room = s.room;
  let offer: OfferMessage;
  let hints: LanHint[];
  try {
    emit({ type: "connected" });
    try {
      offer = checkOffer(await s.ctrl.recv());
      hints = checkHints(await s.ctrl.recv());
    } catch (err) {
      throw receiveFailure(err);
    }
  } catch (err) {
    room.close();
    throw err;
  }
  let answered = false;
  const once = (what: string) => {
    if (answered)
      throw new Error(`${what}() after the offer was already answered (room ${room.nameplate})`);
    answered = true;
  };
  // Ctrl-C before answering (e.g. at an --ask prompt): tell the sender instead of leaving it waiting.
  opts.signal?.addEventListener(
    "abort",
    () => {
      if (answered) return;
      answered = true;
      void s.ctrl
        .send({ t: "done", ok: false, code: ErrorCode.REJECTED }, true)
        .catch(ignore) // best effort: the sender also bounds its wait
        .finally(() => room.close());
    },
    { once: true },
  );
  const { kind, name, fileCount, bytes, size } = offer;
  const shown: OfferInfo = { kind, name, fileCount, bytes, size };
  return {
    offer: shown,
    /** Receive into `sink` (decrypted plaintext); resolves after done{ok:true} is sent. */
    async accept(sink: (plain: ReadableStream<Uint8Array>) => Promise<void>): Promise<void> {
      once("accept");
      try {
        await s.ctrl.send({ t: "accept" });
        const wire = await receiveOverChannel(opts.env, s, hints, offer.wireBytes, (via) =>
          emit({ type: "transport", via }),
        );
        let complete = false;
        const plain = wire.pipeThrough(createOpenStream(s.isk, BigInt(offer.bytes))).pipeThrough(
          progress(offer.bytes, emit, () => {
            complete = true;
          }),
        );
        await sink(plain);
        if (!complete) throw new Error("sink returned before the stream ended");
      } catch (err) {
        const failure = receiveFailure(err);
        const c = (failure as { code?: unknown }).code;
        // Detached so the sender hears about it even when the user aborted.
        await s.ctrl
          .send({ t: "done", ok: false, ...(isErrorCode(c) ? { code: c } : {}) }, true)
          .catch(ignore); // already failing; the sender bounds its wait for done
        room.close();
        throw failure;
      }
      try {
        await s.ctrl.send({ t: "done", ok: true });
      } finally {
        room.close();
      }
    },
    /** Decline the offer; the sender's transfer() throws REJECTED. */
    async reject(): Promise<void> {
      once("reject");
      try {
        await s.ctrl.send({ t: "reject" });
      } finally {
        room.close();
      }
    },
  };
}

/** A paired receive: the verified offer plus accept/reject. */
export type ReceiveSession = Awaited<ReturnType<typeof startReceive>>;

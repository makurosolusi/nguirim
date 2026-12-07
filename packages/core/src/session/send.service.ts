/** Sender side of the transfer API: room → code → PAKE → offer → transport → sealed stream. */

import {
  type ControlMessage,
  type DoneMessage,
  ErrorCode,
  generateSecretWords,
  MAX_TRANSFER_BYTES,
  PAIRING_TTL_S,
  type SenderReport,
} from "@nguirim/shared";
import { createSealStream, wireBytes } from "../crypto/stream-aead.service.ts";
import { senderLan, sendOverChannel, withTimeout } from "../transport/channel.service.ts";
import { type Session, senderPake } from "../transport/handshake.service.ts";
import { createRoom } from "../transport/mailbox.client.ts";
import type { Mailbox } from "../transport/mailbox.types.ts";
import { isErrorCode, TransferError, transferError } from "../transport/transfer.error.ts";
import type { TransportEnv, Via } from "../transport/transport.env.ts";
import type { OfferInfo } from "./offer.check.ts";
import { ignore, progress, type TransferEvent } from "./progress.stream.ts";

/** A sender mailbox with its code, PAKE started; `finish()` completes it once the receiver answers. */
export interface SendRendezvous {
  room: Mailbox;
  code: string;
  finish(): Promise<Session>;
}

/** Options of `startSend`. */
export interface SendOptions {
  server: URL;
  env: TransportEnv;
  onEvent?: (e: TransferEvent) => void;
  signal?: AbortSignal;
  /** Replaces the relay room + PAKE start (e.g. an offline mailbox); default `relaySendRendezvous`. */
  rendezvous?: (opts: SendOptions) => Promise<SendRendezvous>;
}

/** Default rendezvous: create a relay room, pick the secret and post the sender's PAKE message. */
export async function relaySendRendezvous(opts: SendOptions): Promise<SendRendezvous> {
  const room = await createRoom(opts.server, opts.signal);
  const secret = generateSecretWords();
  const finish = await senderPake(room, secret).catch(async (err) => {
    await room.remove({ ok: false });
    throw err;
  });
  return { room, code: `${room.nameplate}-${secret}`, finish };
}

/**
 * Sender-side waits; mutable only so tests can shorten them. `doneWaitMs`: after the last byte
 * (amendment 5), extended by the streaming time because over HTTP the receiver may still be
 * draining the relay buffer, which it empties at about the rate we filled it. `answerWaitMs`:
 * for accept/reject/transport, matching the pairing TTL.
 */
export const senderTimeouts = {
  doneWaitMs: 60_000,
  answerWaitMs: PAIRING_TTL_S * 1000,
  /** After a transport failure, how long to wait for the receiver's sealed done{ok:false} reason. */
  failReasonWaitMs: 2000,
};
const unexpected = (role: "send" | "receive", m: ControlMessage, want: string) =>
  transferError(ErrorCode.INTEGRITY, role, new Error(`expected ${want}, got ${m.t}`));

const noAnswer = (cause: Error) =>
  new TransferError("NETWORK", "The receiver never answered — run send again.", { cause });
const noDone = (cause: Error) =>
  new TransferError(
    "NETWORK",
    "The receiver never confirmed it got everything — check with them.",
    {
      cause,
    },
  );

/** The receiver reported a failure with sealed done{ok:false, code}. */
function peerFailed(m: DoneMessage): TransferError {
  const code = isErrorCode(m.code) ? m.code : ErrorCode.INTERNAL;
  return transferError(code, "send", new Error(`receiver reported ${String(m.code)}`));
}

/** Creates the room and returns the code immediately; transfer() does PAKE, offer, transport and streaming. */
export async function startSend(opts: SendOptions) {
  const emit = opts.onEvent ?? ignore;
  const { room, code, finish } = await (opts.rendezvous ?? relaySendRendezvous)(opts);
  let started = false;
  return {
    code,
    /** Resolves after the receiver's done{ok:true}; `payload()` is called once, after the transport is up. */
    async transfer(offer: OfferInfo, payload: () => ReadableStream<Uint8Array>): Promise<void> {
      if (started) throw new Error(`transfer() already ran for room ${room.nameplate}`);
      started = true;
      let lan: Awaited<ReturnType<typeof senderLan>> = null;
      let report: SenderReport = { ok: false };
      let usedVia = null as Via | null; // set by the transport callback below
      try {
        const { bytes } = offer;
        if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_TRANSFER_BYTES) {
          throw transferError(ErrorCode.TOO_LARGE, "send", new Error(`offer.bytes ${bytes}`));
        }
        emit({ type: "waiting" });
        const s = await finish();
        emit({ type: "connected" });
        const total = Number(wireBytes(BigInt(offer.bytes)));
        const { kind, name, fileCount, size } = offer;
        await s.ctrl.send({ t: "offer", kind, name, fileCount, bytes, size, wireBytes: total });
        lan = await senderLan(opts.env, s);
        await s.ctrl.send({ t: "lan-hints", addrs: lan?.hints ?? [] });
        const answered = (p: Promise<ControlMessage>) =>
          withTimeout(p, senderTimeouts.answerWaitMs, "waiting for the receiver", noAnswer);
        const answer = await answered(s.ctrl.recv());
        if (answer.t === "reject") throw transferError(ErrorCode.REJECTED, "send");
        if (answer.t === "done" && !answer.ok) throw peerFailed(answer);
        if (answer.t !== "accept") throw unexpected("send", answer, "accept");
        const via = await answered(s.ctrl.recv());
        if (via.t === "done" && !via.ok) throw peerFailed(via);
        if (via.t !== "transport") throw unexpected("send", via, "transport");
        const peer = s.ctrl.recv();
        peer.catch(ignore); // raced below; failures surface there
        const wire = () =>
          payload()
            .pipeThrough(progress(offer.bytes, emit))
            .pipeThrough(createSealStream(s.isk, BigInt(offer.bytes)));
        const streamStart = Date.now();
        const sending = sendOverChannel(opts.env, s, lan, via, total, wire, (v) => {
          usedVia = v;
          emit({ type: "transport", via: v });
        });
        sending.catch(ignore); // raced below; a done{ok} that wins makes later send errors moot
        const early = await Promise.race([sending.then(() => null), peer]).catch((err) =>
          // A receiver that stops on purpose (sink failure) tears down the transport and posts a
          // sealed done{ok:false}; the mailbox is not ordered with the transport, so the teardown
          // can arrive first. Prefer the receiver's reason over the broken transport.
          withTimeout(peer, senderTimeouts.failReasonWaitMs, "waiting for the receiver's reason")
            .catch(() => null)
            .then((m) => {
              throw m?.t === "done" && !m.ok ? peerFailed(m) : err;
            }),
        );
        const doneMs = senderTimeouts.doneWaitMs + (Date.now() - streamStart);
        const done = early ?? (await withTimeout(peer, doneMs, "waiting for done", noDone));
        if (done.t !== "done") throw unexpected("send", done, "done");
        if (!done.ok) throw peerFailed(done);
        if (usedVia) {
          const durationMs = Date.now() - streamStart;
          report = { ok: true, kind, via: usedVia, bytes, durationMs };
        }
      } finally {
        lan?.close();
        room.close();
        await room.remove(report);
      }
    },
  };
}

/** A started send: the code to show and `transfer()` to run once. */
export type SendSession = Awaited<ReturnType<typeof startSend>>;

/** Public transfer API: code → PAKE → offer → transport → streamed, verified bytes (PLAN §2.2). */

import {
  createOpenStream,
  createRoom,
  createSealStream,
  IntegrityError,
  isErrorCode,
  joinRoom,
  receiverPake,
  type Session,
  senderPake,
  TransferError,
  transferError,
  wireBytes,
} from "@nguirim/core";
import {
  CodeError,
  type ControlMessage,
  type DoneMessage,
  ErrorCode,
  generateSecretWords,
  type LanHintsMessage,
  MAX_TRANSFER_BYTES,
  type OfferMessage,
  PAIRING_TTL_S,
  parseCode,
  type SenderReport,
} from "@nguirim/shared";
import {
  receiveOverChannel,
  senderLan,
  sendOverChannel,
  type Via,
  withTimeout,
} from "./channel.service.ts";
import type { LanHint } from "./lan.service.ts";

/** Progress and state changes reported to the CLI. */
export type TransferEvent =
  | { type: "waiting" } // sender: code printed, waiting for receiver
  | { type: "connected" } // PAKE confirmed
  | { type: "transport"; via: "lan" | "ws" | "http" }
  | { type: "progress"; bytes: number; total: number }; // plaintext bytes

/** What is being sent, as shown to the receiver. */
export interface OfferInfo {
  kind: "files" | "text";
  name: string;
  fileCount: number;
  bytes: number;
  /** Display-only content size; `bytes` stays the integrity/stream length. */
  size?: number | undefined;
}

/** Options of `startSend`. */
export interface SendOptions {
  server: URL;
  onEvent?: (e: TransferEvent) => void;
  signal?: AbortSignal;
}

/** Options of `startReceive`. */
export interface ReceiveOptions {
  server: URL;
  code: string;
  onEvent?: (e: TransferEvent) => void;
  signal?: AbortSignal;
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
const MAX_LAN_HINTS = 32;
const MAX_PORT = 65_535;

const ignore = () => undefined;

/** Pass-through that reports plaintext progress; `onEnd` runs when the input completed. */
function progress(total: number, emit: (e: TransferEvent) => void, onEnd = ignore) {
  let bytes = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      bytes += chunk.length;
      ctl.enqueue(chunk);
      emit({ type: "progress", bytes, total });
    },
    flush: () => onEnd(),
  });
}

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
  const room = await createRoom(opts.server, opts.signal);
  const secret = generateSecretWords();
  const finish = await senderPake(room, secret).catch(async (err) => {
    await room.remove({ ok: false });
    throw err;
  });
  let started = false;
  return {
    code: `${room.nameplate}-${secret}`,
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
        lan = await senderLan(s);
        await s.ctrl.send({ t: "lan-hints", addrs: lan?.hints ?? [] });
        const answered = (p: Promise<ControlMessage>) =>
          withTimeout(p, senderTimeouts.answerWaitMs, "waiting for the receiver", noAnswer);
        const answer = await answered(s.ctrl.recv());
        if (answer.t === "reject") throw transferError(ErrorCode.REJECTED, "send");
        if (answer.t === "done" && !answer.ok) throw peerFailed(answer);
        if (answer.t !== "accept") throw unexpected("send", answer, "accept");
        const via = await answered(s.ctrl.recv());
        if (via.t !== "transport") throw unexpected("send", via, "transport");
        const peer = s.ctrl.recv();
        peer.catch(ignore); // raced below; failures surface there
        const wire = () =>
          payload()
            .pipeThrough(progress(offer.bytes, emit))
            .pipeThrough(createSealStream(s.isk, BigInt(offer.bytes)));
        const streamStart = Date.now();
        const sending = sendOverChannel(s, lan, via, total, wire, (v) => {
          usedVia = v;
          emit({ type: "transport", via: v });
        });
        sending.catch(ignore); // raced below; a done{ok} that wins makes later send errors moot
        const early = await Promise.race([sending.then(() => null), peer]).catch((err) =>
          // A receiver that stops on purpose (sink failure) closes the transport before its
          // sealed done{ok:false} arrives; report its reason rather than the broken transport.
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

function checkOffer(m: ControlMessage): OfferMessage {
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

function checkHints(m: ControlMessage): LanHint[] {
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
  let code: { nameplate: string; password: string };
  try {
    code = parseCode(opts.code);
  } catch (err) {
    if (err instanceof CodeError)
      throw new TransferError(ErrorCode.BAD_REQUEST, err.message, { cause: err });
    throw err;
  }
  const room = await joinRoom(opts.server, code.nameplate, opts.signal);
  let s: Session;
  let offer: OfferMessage;
  let hints: LanHint[];
  try {
    s = await receiverPake(room, code.password);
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
  return {
    offer: {
      kind: offer.kind,
      name: offer.name,
      fileCount: offer.fileCount,
      bytes: offer.bytes,
      size: offer.size,
    },
    /** Receive into `sink` (decrypted plaintext); resolves after done{ok:true} is sent. */
    async accept(sink: (plain: ReadableStream<Uint8Array>) => Promise<void>): Promise<void> {
      once("accept");
      try {
        await s.ctrl.send({ t: "accept" });
        const wire = await receiveOverChannel(s, hints, offer.wireBytes, (via) =>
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

/**
 * Offline rendezvous (docs/protocol.md §11): the sender listens on TCP and answers discovery; each
 * connection runs its own PAKE over a `SocketMailbox`; the first confirmed session wins. Wrong
 * codes are capped at OFFLINE_MAX_FAILURES per code on both sides. Data then uses the LAN transport.
 */

import { connect, createServer, type Socket } from "node:net";
import {
  type Mailbox,
  networkError,
  type ParsedCode,
  type ReceiveOptions,
  receiverPake,
  type SendOptions,
  type SendRendezvous,
  type Session,
  senderPake,
  TransferError,
  transferError,
} from "@nguirim/core";
import {
  ErrorCode,
  generateSecretWords,
  OFFLINE_MAX_FAILURES,
  OFFLINE_MAX_PENDING,
  OFFLINE_PAKE_IDLE_MS,
  OFFLINE_PRECHECK_MS,
  PAIRING_TTL_S,
  pickWord,
} from "@nguirim/shared";
import {
  type Candidate,
  defaultOfflineNet,
  discover,
  type OfflineNet,
  respondDiscovery,
} from "./offline-discovery.service.ts";
import { SocketMailbox } from "./socket.mailbox.ts";

/** How many first words the sender tries before keeping one that another sender also uses. */
const MAX_PICKS = 5;

const isWrongCode = (e: unknown) => e instanceof TransferError && e.code === ErrorCode.WRONG_CODE;

/** Sender gave up after too many wrong codes. */
export const tooManyWrongCodes = () =>
  new TransferError(ErrorCode.WRONG_CODE, "Someone tried wrong codes — start again.");

/** First word nobody on the network answers for (OFFLINE_PRECHECK_MS each try). */
async function pickNameplate(net: OfflineNet, signal?: AbortSignal): Promise<string> {
  let np = pickWord();
  for (let i = 1; i < MAX_PICKS; i++) {
    if ((await discover(np, { net, windowMs: OFFLINE_PRECHECK_MS, signal })).length === 0) break;
    np = pickWord();
  }
  return np;
}

/** Destroys the socket when PAKE has not finished in time; the caller clears it on success. */
const idleGuard = (socket: Socket) => setTimeout(() => socket.destroy(), OFFLINE_PAKE_IDLE_MS);

/**
 * The sender's rendezvous for `startSend`: TCP listener + discovery responder. The returned
 * `room` only owns cleanup (close/remove stop everything); sessions run on per-connection mailboxes.
 */
export function offlineSendRendezvous(
  net: OfflineNet = defaultOfflineNet,
  log: (message: string) => void = () => undefined,
) {
  return async (opts: SendOptions): Promise<SendRendezvous> => {
    const nameplate = await pickNameplate(net, opts.signal);
    const secret = generateSecretWords();
    const pending = new Set<Socket>();
    let failures = 0;
    let settled = false;
    let winner: Mailbox | null = null;
    let resolveWin!: (s: Session) => void;
    let rejectWin!: (e: Error) => void;
    const won = new Promise<Session>((res, rej) => {
      resolveWin = res;
      rejectWin = rej;
    });
    won.catch(() => undefined); // surfaced by finish(); may settle before it is called

    const server = createServer();
    let responder: { close(): void } | null = null;
    const shutdown = () => {
      server.close();
      responder?.close();
      responder = null;
      for (const s of pending) s.destroy();
      pending.clear();
      clearTimeout(ttl);
    };
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      shutdown();
      fn();
    };
    const ttl = setTimeout(
      () => settle(() => rejectWin(transferError(ErrorCode.ROOM_EXPIRED, "send"))),
      PAIRING_TTL_S * 1000,
    );
    const onAbort = () => settle(() => rejectWin(networkError("offline rendezvous (aborted)")));
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    server.on("connection", async (socket) => {
      if (settled || pending.size >= OFFLINE_MAX_PENDING) return void socket.destroy();
      pending.add(socket);
      const timer = idleGuard(socket);
      const mailbox = new SocketMailbox(socket, "send", nameplate, opts.signal);
      try {
        const session = await (await senderPake(mailbox, secret))();
        clearTimeout(timer);
        pending.delete(socket);
        if (settled) return void mailbox.close();
        winner = mailbox;
        settle(() => resolveWin(session));
      } catch (err) {
        clearTimeout(timer);
        pending.delete(socket);
        socket.destroy();
        if (settled || !isWrongCode(err)) return; // idle or closed early: not a guess
        failures++;
        log(`offline: wrong code attempt ${failures} of ${OFFLINE_MAX_FAILURES}`);
        if (failures >= OFFLINE_MAX_FAILURES) settle(() => rejectWin(tooManyWrongCodes()));
      }
    });
    server.on("error", (e) => settle(() => rejectWin(networkError("offline listener", e))));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as { port: number };
    try {
      responder = await respondDiscovery(nameplate, port, net, log);
    } catch (err) {
      shutdown();
      throw err;
    }

    const room: Mailbox = {
      role: "send",
      nameplate,
      signal: opts.signal ?? new AbortController().signal,
      post: () => Promise.reject(networkError("offline listener has no channel")),
      next: () => Promise.reject(networkError("offline listener has no channel")),
      close: () => {
        settle(() => rejectWin(networkError("offline rendezvous (closed)")));
        opts.signal?.removeEventListener("abort", onAbort);
        winner?.close();
      },
      remove: async () => {
        room.close();
        return true;
      },
    };
    return { room, code: `${nameplate}-${secret}`, finish: () => won };
  };
}

/** Connects to one candidate; null when it does not answer in time. */
function dial(c: Candidate, signal?: AbortSignal): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect({ host: c.host, port: c.port });
    const timer = idleGuard(socket);
    const fail = () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(null);
    };
    socket.once("error", fail);
    socket.once("close", fail);
    signal?.addEventListener("abort", fail, { once: true });
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.off("error", fail);
      socket.off("close", fail);
      signal?.removeEventListener("abort", fail);
      resolve(socket);
    });
  });
}

/**
 * The receiver's rendezvous for `startReceive` over discovered `candidates`, tried in turn.
 * OFFLINE_MAX_FAILURES wrong codes end it ("ask for a new code"); none reachable is NETWORK.
 */
export function offlineReceiveRendezvous(candidates: Candidate[]) {
  return async (code: ParsedCode, opts: ReceiveOptions): Promise<Session> => {
    let failures = 0;
    for (const c of candidates) {
      if (opts.signal?.aborted) break;
      const socket = await dial(c, opts.signal);
      if (!socket) continue;
      const timer = idleGuard(socket);
      const mailbox = new SocketMailbox(socket, "receive", code.nameplate, opts.signal);
      try {
        const session = await receiverPake(mailbox, code.password);
        clearTimeout(timer);
        return session;
      } catch (err) {
        clearTimeout(timer);
        socket.destroy();
        if (!isWrongCode(err)) continue;
        if (++failures >= OFFLINE_MAX_FAILURES)
          throw new TransferError(
            ErrorCode.WRONG_CODE,
            `Wrong code ${OFFLINE_MAX_FAILURES} times — ask for a new code.`,
            { cause: err },
          );
      }
    }
    if (failures > 0) throw transferError(ErrorCode.WRONG_CODE, "receive");
    throw new TransferError("NETWORK", "Couldn't find the sender on this network.", {
      cause: new Error(`offline rendezvous: ${candidates.length} candidates, none paired`),
    });
  };
}

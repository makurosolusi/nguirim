/** The Mailbox seam: PAKE, control messages and LAN data over a non-relay mailbox. */

import { expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { generateSecretWords, type MailboxMessage, pickWord } from "@nguirim/shared";
import {
  type LanCapability,
  type Mailbox,
  type OfferInfo,
  receiverPake,
  senderPake,
  startReceive,
  startSend,
  type TransportEnv,
} from "../../src/index.ts";
import type { Role } from "../../src/transport/transfer.error.ts";

/** In-memory mailbox; messages go through JSON like on the wire. */
class MemMailbox implements Mailbox {
  peer!: MemMailbox;
  private queue: MailboxMessage[] = [];
  private waiters: (() => void)[] = [];
  private stop = new AbortController();
  readonly signal = this.stop.signal;
  constructor(
    readonly role: Role,
    readonly nameplate: string,
  ) {}
  async post(msg: MailboxMessage): Promise<void> {
    this.peer.queue.push(JSON.parse(JSON.stringify(msg)));
    for (const w of this.peer.waiters.splice(0)) w();
  }
  async next(): Promise<MailboxMessage> {
    for (;;) {
      const m = this.queue.shift();
      if (m) return m;
      if (this.signal.aborted) throw new Error("mem mailbox closed");
      await new Promise<void>((r) => this.waiters.push(r));
    }
  }
  closed = false;
  removed = false;
  close(): void {
    this.closed = true;
    this.stop.abort();
    for (const w of this.waiters.splice(0)) w();
  }
  async remove(): Promise<boolean> {
    this.removed = true;
    return true;
  }
}

function memPair(): [MemMailbox, MemMailbox] {
  const np = pickWord();
  const a = new MemMailbox("send", np);
  const b = new MemMailbox("receive", np);
  a.peer = b;
  b.peer = a;
  return [a, b];
}

/** LAN capability over one in-memory pipe (no sockets). */
function memLan(): LanCapability<TransformStream<Uint8Array, Uint8Array>> {
  const pipe = new TransformStream<Uint8Array, Uint8Array>();
  return {
    listen: async () => ({
      hints: [{ host: "127.0.0.1", port: 1 }],
      selected: Promise.resolve(pipe),
      close: () => undefined,
    }),
    dial: async () => pipe,
    send: (socket, wire) => wire.pipeTo(socket.writable),
    receive: (socket) => socket.readable,
  };
}

const noSocket = () => {
  throw new Error("relay socket must not be opened");
};
const server = new URL("http://relay.invalid/"); // test-only: never contacted

/** Start `transfer()` (it finishes PAKE), then pair the receiver over the same in-memory mailbox. */
async function pair(env: TransportEnv, offer: OfferInfo, data: Uint8Array) {
  const [a, b] = memPair();
  const sender = await startSend({
    server,
    env,
    rendezvous: async () => {
      const secret = generateSecretWords();
      return { room: a, code: `${a.nameplate}-${secret}`, finish: await senderPake(a, secret) };
    },
  });
  const sent = sender.transfer(offer, () => new Blob([data]).stream());
  sent.catch(() => undefined); // each test awaits it
  const receiver = await startReceive({
    server,
    env,
    code: sender.code,
    rendezvous: (code) => receiverPake(b, code.password),
  });
  return { sent, receiver };
}

test("PAKE, offer and LAN data run over an injected in-memory mailbox", async () => {
  const data = new Uint8Array(randomBytes(300_000));
  const offer = { kind: "files" as const, name: "a.bin", fileCount: 1, bytes: data.length };
  const { sent, receiver } = await pair({ openSocket: noSocket, lan: memLan() }, offer, data);
  expect(receiver.offer).toEqual({ ...offer, size: undefined });
  let got = new Uint8Array(0);
  await receiver.accept(async (plain) => {
    got = new Uint8Array(await new Response(plain).arrayBuffer());
  });
  await sent;
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  expect(sha(got)).toBe(sha(data));
});

test("a non-relay mailbox without LAN fails relay transports with NETWORK", async () => {
  const offer = { kind: "text" as const, name: "t", fileCount: 1, bytes: 3 };
  const { sent, receiver } = await pair({ openSocket: noSocket }, offer, new Uint8Array(3));
  const accepted = receiver.accept(async (plain) => {
    await new Response(plain).arrayBuffer();
  });
  const err = await accepted.catch((e: Error) => e);
  expect(err).toMatchObject({ code: "NETWORK" });
  expect(String((err as Error).cause)).toContain("relay transport (offline session) failed");
  // The receiver posts done{ok:false} instead of transport{via}; the sender surfaces it via peerFailed
  // (NETWORK is not a protocol ErrorCode, so the done carries no code and reads as INTERNAL).
  await expect(sent).rejects.toMatchObject({ code: "INTERNAL" });
});

test("a wrong code over an injected mailbox fails both sides and tears the mailboxes down", async () => {
  const [a, b] = memPair();
  const env = { openSocket: noSocket };
  const sender = await startSend({
    server,
    env,
    rendezvous: async () => {
      const secret = generateSecretWords();
      return { room: a, code: `${a.nameplate}-${secret}`, finish: await senderPake(a, secret) };
    },
  });
  const offer = { kind: "text" as const, name: "t", fileCount: 1, bytes: 1 };
  const sent = sender.transfer(offer, () => new Blob([new Uint8Array(1)]).stream());
  sent.catch(() => undefined); // awaited below
  let wrong = sender.code;
  while (wrong === sender.code) wrong = `${a.nameplate}-${generateSecretWords()}`;
  const received = startReceive({
    server,
    env,
    code: wrong,
    // The injector owns cleanup when its rendezvous throws (like relayReceiveRendezvous).
    rendezvous: async (code) => {
      try {
        return await receiverPake(b, code.password);
      } catch (err) {
        b.close();
        throw err;
      }
    },
  });
  await expect(received).rejects.toMatchObject({ code: "WRONG_CODE" });
  await expect(sent).rejects.toMatchObject({ code: "WRONG_CODE" });
  expect(a.removed).toBe(true);
  expect(a.closed).toBe(true);
  expect(b.closed).toBe(true);
});

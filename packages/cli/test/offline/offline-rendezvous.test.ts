/** Offline rendezvous over loopback: honest pairing, attackers first, wrong-code caps, spoofed answers. */

import { describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { connect, createServer, type Socket } from "node:net";
import { receiverPake, senderPake } from "@nguirim/core";
import { generateSecretWords, OFFLINE_MAX_PENDING, parseCode } from "@nguirim/shared";
import { type Candidate, discover } from "../../src/offline/offline-discovery.service.ts";
import {
  offlineReceiveRendezvous,
  offlineSendRendezvous,
} from "../../src/offline/offline-rendezvous.service.ts";
import { SocketMailbox } from "../../src/offline/socket.mailbox.ts";
import { startReceive, startSend, type TransferEvent } from "../../src/transport/transport.env.ts";
import { testNet, unforcedTransport } from "./offline.harness.ts";

const server = new URL("http://relay.invalid/"); // test-only: offline never contacts it
const TEST_MS = 20_000;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function dialRaw(c: Candidate): Promise<Socket> {
  const s = connect({ host: c.host, port: c.port });
  await new Promise<void>((resolve, reject) => {
    s.once("connect", resolve);
    s.once("error", reject);
  });
  return s;
}

/** An offline sender for `data`; `listener` is its TCP address found through discovery. */
async function offlineSender(data: Uint8Array) {
  const net = testNet();
  const events: TransferEvent[] = [];
  const session = await startSend({
    server,
    onEvent: (e) => events.push(e),
    rendezvous: offlineSendRendezvous(net),
  });
  const offer = { kind: "files" as const, name: "a.bin", fileCount: 1, bytes: data.length };
  const sent = session.transfer(offer, () => new Blob([data]).stream());
  sent.catch(() => undefined); // each test awaits it
  const { nameplate } = parseCode(session.code);
  const found = await discover(nameplate, { net, windowMs: 600 });
  const listener = found.find((c) => c.host === "127.0.0.1") as Candidate;
  expect(listener).toBeDefined();
  return { net, code: session.code, nameplate, sent, events, listener };
}

/** Receive `code` from `candidates`; resolves with the bytes and the transport events. */
async function receiveFrom(code: string, candidates: Candidate[]) {
  const events: TransferEvent[] = [];
  const r = await startReceive({
    server,
    code,
    onEvent: (e) => events.push(e),
    rendezvous: offlineReceiveRendezvous(candidates),
  });
  let got = new Uint8Array(0);
  await r.accept(async (plain) => {
    got = new Uint8Array(await new Response(plain).arrayBuffer());
  });
  return { got, events };
}

/** A different valid code with the same first word. */
function wrongCode(code: string): string {
  const { nameplate } = parseCode(code);
  let w = code;
  while (w === code) w = `${nameplate}-${generateSecretWords()}`;
  return w;
}

/** One wrong-PAKE attempt against the listener; resolves with the attacker's error code. */
async function wrongPake(listener: Candidate, code: string): Promise<unknown> {
  const { nameplate, password } = parseCode(wrongCode(code));
  const mb = new SocketMailbox(await dialRaw(listener), "receive", nameplate);
  const err = await receiverPake(mb, password).then(
    () => null,
    (e) => e,
  );
  mb.close();
  return (err as { code?: unknown } | null)?.code;
}

describe("offline rendezvous", () => {
  unforcedTransport();
  test(
    "honest pairing transfers over LAN",
    async () => {
      const data = new Uint8Array(randomBytes(2_000_000));
      const s = await offlineSender(data);
      const { got, events } = await receiveFrom(s.code, [s.listener]);
      await s.sent;
      expect(sha(got)).toBe(sha(data));
      expect(events).toContainEqual({ type: "transport", via: "lan" });
      expect(s.events).toContainEqual({ type: "transport", via: "lan" });
    },
    TEST_MS,
  );

  test(
    "attackers first (garbage, idle, wrong PAKE) → the honest receiver still succeeds",
    async () => {
      const data = new Uint8Array(randomBytes(100_000));
      const s = await offlineSender(data);
      const garbage = await dialRaw(s.listener);
      const garbageClosed = new Promise((r) => garbage.once("close", r));
      garbage.resume(); // drain the sender's pake so "close" can fire
      garbage.write("garbage\n");
      await garbageClosed; // counted as a failed handshake (1)
      const idle = await dialRaw(s.listener); // never speaks: dropped later, not counted
      expect(await wrongPake(s.listener, s.code)).toBe("WRONG_CODE"); // (2)
      const { got } = await receiveFrom(s.code, [s.listener]);
      await s.sent;
      expect(sha(got)).toBe(sha(data));
      idle.destroy();
    },
    TEST_MS,
  );

  test(
    "three wrong codes: the sender fails WRONG_CODE and the listener refuses connections",
    async () => {
      const s = await offlineSender(new Uint8Array(10));
      for (let i = 0; i < 3; i++) expect(await wrongPake(s.listener, s.code)).toBe("WRONG_CODE");
      const err = await s.sent.catch((e: Error) => e);
      expect(err).toMatchObject({ code: "WRONG_CODE" });
      expect((err as Error).message).toContain("Someone tried wrong codes");
      await expect(dialRaw(s.listener)).rejects.toMatchObject({ code: "ECONNREFUSED" });
      expect(await discover(s.nameplate, { net: s.net, windowMs: 600 })).toEqual([]);
      await expect(receiveFrom(s.code, [s.listener])).rejects.toMatchObject({ code: "NETWORK" });
    },
    TEST_MS,
  );

  test(
    "a spoofed `here` (dead port, junk server) is skipped",
    async () => {
      const data = new Uint8Array(randomBytes(50_000));
      const s = await offlineSender(data);
      const junk = createServer((sock) => sock.end("garbage\n"));
      await new Promise<void>((r) => junk.listen(0, "127.0.0.1", r));
      const dead = createServer();
      await new Promise<void>((r) => dead.listen(0, "127.0.0.1", r));
      const deadPort = (dead.address() as { port: number }).port;
      dead.close();
      const spoofs = [
        { host: "127.0.0.1", port: deadPort },
        { host: "127.0.0.1", port: (junk.address() as { port: number }).port },
      ];
      const { got } = await receiveFrom(s.code, [...spoofs, s.listener]);
      await s.sent;
      expect(sha(got)).toBe(sha(data));
      junk.close();
    },
    TEST_MS,
  );

  test(
    "receiver: three wrong-code senders → ask for a new code",
    async () => {
      const code = `sapi-${generateSecretWords()}`;
      const fakes = await Promise.all(
        [0, 1, 2].map(async () => {
          const srv = createServer(async (sock) => {
            const mb = new SocketMailbox(sock, "send", "sapi");
            await (await senderPake(mb, generateSecretWords()))().catch(() => undefined);
          });
          await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
          return srv;
        }),
      );
      const candidates = fakes.map((f) => ({
        host: "127.0.0.1",
        port: (f.address() as { port: number }).port,
      }));
      const err = await receiveFrom(code, candidates).catch((e: Error) => e);
      expect(err).toMatchObject({ code: "WRONG_CODE" });
      expect((err as Error).message).toContain("ask for a new code");
      for (const f of fakes) f.close();
    },
    TEST_MS,
  );

  test("no reachable candidate → NETWORK on this network", async () => {
    const err = await receiveFrom(`sapi-${generateSecretWords()}`, [
      { host: "127.0.0.1", port: 1 },
    ]).catch((e: Error) => e);
    expect(err).toMatchObject({ code: "NETWORK" });
    expect((err as Error).message).toBe("Couldn't find the sender on this network.");
  });

  test(
    `more than ${OFFLINE_MAX_PENDING} pending connections are dropped`,
    async () => {
      const s = await offlineSender(new Uint8Array(10));
      const held = await Promise.all(
        Array.from({ length: OFFLINE_MAX_PENDING }, () => dialRaw(s.listener)),
      );
      await Bun.sleep(50);
      const extra = await dialRaw(s.listener);
      await new Promise((r) => extra.once("close", r));
      for (const h of held) h.destroy();
      await Bun.sleep(300); // the sender frees a slot once it sees the close
      // Idle drops are not wrong codes: the honest receiver can still pair.
      await receiveFrom(s.code, [s.listener]);
      await s.sent;
    },
    TEST_MS,
  );
});

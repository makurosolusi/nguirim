/** Offline rendezvous over loopback: honest pairing, attackers first, wrong-code caps, spoofed answers. */

import { describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { connect, createServer, type Socket } from "node:net";
import { receiverPake, senderPake } from "@nguirim/core";
import {
  generateSecretWords,
  OFFLINE_MAX_FAILURES,
  OFFLINE_MAX_PENDING,
  parseCode,
} from "@nguirim/shared";
import { type Candidate, discover } from "../../src/offline/offline-discovery.service.ts";
import {
  offlineReceiveRendezvous,
  offlineSendRendezvous,
} from "../../src/offline/offline-rendezvous.service.ts";
import { SocketMailbox } from "../../src/offline/socket.mailbox.ts";
import { startReceive, startSend, type TransferEvent } from "../../src/transport/transport.env.ts";
import { testNet } from "./offline.harness.ts";

const server = new URL("http://relay.invalid/"); // test-only: offline never contacts it
const TEST_MS = 20_000;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const portOf = (srv: { address(): unknown }) => (srv.address() as { port: number }).port;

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
      expect(await wrongPake(s.listener, s.code)).toBe("WRONG_CODE");
      expect(await wrongPake(s.listener, s.code)).toBe("WRONG_CODE");
      // The third mismatch closes everything at once; that guess gets no answer at all.
      expect(await wrongPake(s.listener, s.code)).toBe("NETWORK");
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

  test(
    "junk candidates before our confirm are skipped, not counted as wrong codes",
    async () => {
      const data = new Uint8Array(randomBytes(20_000));
      const s = await offlineSender(data);
      const badPake = JSON.stringify({ t: "pake", sid: "AAAA", y: "AAAA" }); // wrong lengths
      const junk = await Promise.all(
        ["garbage\n", "garbage\n", `${badPake}\n`, `${badPake}\n`].map(async (line) => {
          const srv = createServer((sock) => sock.end(line));
          await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
          return srv;
        }),
      );
      const spoofs = junk.map((j) => ({ host: "127.0.0.1", port: portOf(j) }));
      const { got } = await receiveFrom(s.code, [...spoofs, s.listener]);
      await s.sent;
      expect(sha(got)).toBe(sha(data));
      for (const j of junk) j.close();
    },
    TEST_MS,
  );

  test(
    `at most ${OFFLINE_MAX_PENDING} candidates are tried`,
    async () => {
      let connections = 0;
      const srv = createServer((sock) => {
        connections++;
        sock.destroy();
      });
      await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
      const many = Array.from({ length: 12 }, () => ({ host: "127.0.0.1", port: portOf(srv) }));
      const err = await receiveFrom(`sapi-${generateSecretWords()}`, many).catch((e) => e);
      expect(err).toMatchObject({ code: "NETWORK" });
      expect(connections).toBe(OFFLINE_MAX_PENDING);
      srv.close();
    },
    TEST_MS,
  );

  test(
    "silent candidates end at the overall deadline",
    async () => {
      const held: Socket[] = [];
      const silent = createServer((sock) => void held.push(sock));
      await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r));
      const candidates = Array.from({ length: OFFLINE_MAX_PENDING }, () => ({
        host: "127.0.0.1",
        port: portOf(silent),
      }));
      const start = Date.now();
      const err = await startReceive({
        server,
        code: `sapi-${generateSecretWords()}`,
        rendezvous: offlineReceiveRendezvous(candidates, 1500),
      }).catch((e) => e);
      expect(err).toMatchObject({ code: "NETWORK" });
      expect(Date.now() - start).toBeLessThan(3000);
      for (const h of held) h.destroy();
      silent.close();
    },
    TEST_MS,
  );

  test(
    "parallel wrong guesses get at most OFFLINE_MAX_FAILURES answers",
    async () => {
      const s = await offlineSender(new Uint8Array(10));
      const codes = await Promise.all(
        Array.from({ length: OFFLINE_MAX_PENDING }, () => wrongPake(s.listener, s.code)),
      );
      const answered = codes.filter((c) => c === "WRONG_CODE").length;
      expect(answered).toBeLessThanOrEqual(OFFLINE_MAX_FAILURES);
      await expect(s.sent).rejects.toMatchObject({ code: "WRONG_CODE" });
    },
    TEST_MS,
  );

  test("a discovery port that cannot be bound rejects startSend instead of hanging", async () => {
    const net = testNet();
    const blocker = createSocket({ type: "udp4", reuseAddr: false });
    await new Promise<void>((r) => blocker.bind(net.port, r));
    try {
      const p = startSend({ server, rendezvous: offlineSendRendezvous(net) });
      await expect(p).rejects.toMatchObject({ code: "NETWORK" });
    } finally {
      blocker.close();
    }
  });
});

import { afterAll, describe, expect, test } from "bun:test";
import { TransferError } from "@nguirim/core";
import { ErrorCode, WORDLIST } from "@nguirim/shared";
import { startReceive, startSend } from "../../src/transport/transport.env.ts";
import {
  collect,
  random,
  roundTrip,
  startRelay,
  streamOf,
  viaOf,
  withTransport,
} from "./transport.harness.ts";

const relay = startRelay();
afterAll(() => relay.stop());

const MiB = 1024 * 1024;
const text = new TextEncoder().encode("halo dari nguirim");

describe("session", () => {
  test("handshake and text round trip (default transport order)", async () => {
    const r = await withTransport(undefined, () => roundTrip(relay.url, text));
    expect(new TextDecoder().decode(r.got)).toBe("halo dari nguirim");
    expect(r.offer).toEqual({
      kind: "text",
      name: "msg",
      fileCount: 1,
      bytes: text.length,
      size: undefined,
    });
    expect(r.code).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
    expect(r.sendEvents.map((e) => e.type).slice(0, 2)).toEqual(["waiting", "connected"]);
    expect(r.recvEvents[0]).toEqual({ type: "connected" });
    expect(viaOf(r.sendEvents)).toEqual(viaOf(r.recvEvents));
    expect(r.recvEvents.at(-1)).toEqual({
      type: "progress",
      bytes: text.length,
      total: text.length,
    });
    expect(relay.room(r.code.split("-")[0] as string)).toBeUndefined(); // sender deleted the room
  });

  test("empty payload round trips", async () => {
    const r = await withTransport("http", () => roundTrip(relay.url, new Uint8Array(0)));
    expect(r.got.length).toBe(0);
  });

  test("wrong password: both sides get WRONG_CODE and the room is deleted", async () => {
    const sender = await startSend({ server: relay.url });
    const sending = sender.transfer({ kind: "text", name: "x", fileCount: 1, bytes: 1 }, () =>
      streamOf(Uint8Array.of(1)),
    );
    const [np, w2, w3] = sender.code.split("-") as [string, string, string];
    // Always a different last word: swapping w2 and w3 is the real code whenever w2 === w3.
    const wrong3 = WORDLIST.find((w) => w !== w3) as string;
    const receiving = startReceive({ server: relay.url, code: `${np}-${w2}-${wrong3}` });
    const [s, r] = await Promise.allSettled([sending, receiving]);
    expect(s.status === "rejected" && (s.reason as TransferError).code).toBe(ErrorCode.WRONG_CODE);
    expect(r.status === "rejected" && (r.reason as TransferError).code).toBe(ErrorCode.WRONG_CODE);
    expect((s as PromiseRejectedResult).reason.message).toBe(
      "Someone tried a wrong code; the transfer was cancelled for safety.",
    );
    expect((r as PromiseRejectedResult).reason.message).toBe(
      "Wrong code — check it and ask the sender to send again.",
    );
    expect(relay.room(np)).toBeUndefined();
  });

  test("unknown nameplate → ROOM_NOT_FOUND; second receiver → ROOM_CLAIMED", async () => {
    const sender = await startSend({ server: relay.url });
    const np = sender.code.split("-")[0] as string;
    const free = ["sapi", "kuda", "ayam", "bebek", "kucing"].find((w) => !relay.room(w)) as string;
    const missing = startReceive({
      server: relay.url,
      code: `${free}-${sender.code.slice(np.length + 1)}`,
    });
    await expect(missing).rejects.toMatchObject({ code: ErrorCode.ROOM_NOT_FOUND });
    const first = startReceive({ server: relay.url, code: sender.code });
    await Bun.sleep(50); // first join lands before the second
    const second = startReceive({ server: relay.url, code: sender.code });
    await expect(second).rejects.toMatchObject({ code: ErrorCode.ROOM_CLAIMED });
    const sending = sender.transfer({ kind: "text", name: "x", fileCount: 1, bytes: 1 }, () =>
      streamOf(Uint8Array.of(7)),
    );
    await (await first).reject();
    await expect(sending).rejects.toMatchObject({ code: ErrorCode.REJECTED });
  });

  test("reject: sender's transfer() throws REJECTED and never reads the payload", async () => {
    let read = false;
    const sender = await startSend({ server: relay.url });
    const sending = sender.transfer(
      { kind: "files", name: "a.txt", fileCount: 1, bytes: 3 },
      () => {
        read = true;
        return streamOf(Uint8Array.of(1, 2, 3));
      },
    );
    const receiver = await startReceive({ server: relay.url, code: sender.code });
    expect(receiver.offer.kind).toBe("files");
    await receiver.reject();
    const err = (await sending.catch((e) => e)) as TransferError;
    expect(err).toBeInstanceOf(TransferError);
    expect(err.code).toBe(ErrorCode.REJECTED);
    expect(read).toBe(false);
  });

  test("plain abort after confirm is ignored", async () => {
    const r = await withTransport("ws", () =>
      roundTrip(relay.url, text, {
        beforeAccept: async (code) => {
          const room = relay.room(code.split("-")[0] as string);
          room?.mailbox.post("r", { t: "abort", code: ErrorCode.WRONG_CODE });
          room?.mailbox.post("s", { t: "abort", code: ErrorCode.WRONG_CODE });
        },
      }),
    );
    expect(new TextDecoder().decode(r.got)).toBe("halo dari nguirim");
  });

  test("room deleted after confirm: receiver reports the sender stopped (NETWORK)", async () => {
    await withTransport("http", async () => {
      const sender = await startSend({ server: relay.url });
      const sending = sender.transfer({ kind: "files", name: "d", fileCount: 1, bytes: MiB }, () =>
        streamOf(random(MiB)),
      );
      const sendFailed = sending.catch((e) => e);
      const receiver = await startReceive({ server: relay.url, code: sender.code });
      relay.store.remove(sender.code.split("-")[0] as string); // what the sender's Ctrl-C does
      const err = (await receiver
        .accept(async (p) => void (await collect(p)))
        .catch((e) => e)) as TransferError;
      expect(err).toBeInstanceOf(TransferError);
      expect(err.code).toBe("NETWORK");
      expect(err.message).toBe("The sender stopped the transfer.");
      await sendFailed;
    });
  });

  test("sink failure sends done{ok:false}: both sides fail with the sink's code", async () => {
    const sender = await startSend({ server: relay.url });
    const sending = sender.transfer({ kind: "files", name: "d", fileCount: 2, bytes: 5 }, () =>
      streamOf(random(5)),
    );
    const receiver = await startReceive({ server: relay.url, code: sender.code });
    const boom = new TransferError(ErrorCode.UNSAFE_ARCHIVE, "unsafe");
    const accepted = receiver.accept(async (plain) => {
      await plain.cancel();
      throw boom;
    });
    await expect(accepted).rejects.toBe(boom);
    await expect(sending).rejects.toMatchObject({ code: ErrorCode.UNSAFE_ARCHIVE });
  });

  test("forced LAN on 127.0.0.1 round trips 3 MiB", async () => {
    const data = random(3 * MiB);
    const r = await withTransport("lan", () => roundTrip(relay.url, data));
    expect(viaOf(r.recvEvents)).toEqual(["lan"]);
    expect(viaOf(r.sendEvents)).toEqual(["lan"]);
    expect(Buffer.compare(r.got, data)).toBe(0);
  });

  for (const via of ["ws", "http"] as const) {
    test(`forced ${via} round trips 20 MiB byte-identical`, async () => {
      const data = random(20 * MiB);
      const r = await withTransport(via, () => roundTrip(relay.url, data));
      expect(viaOf(r.recvEvents)).toEqual([via]);
      expect(viaOf(r.sendEvents)).toEqual([via]);
      expect(r.got.length).toBe(data.length);
      expect(Buffer.compare(r.got, data)).toBe(0);
    }, 30_000);
  }
});

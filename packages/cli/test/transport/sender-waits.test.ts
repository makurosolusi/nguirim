import { afterAll, afterEach, describe, expect, test } from "bun:test";
import type { TransferError } from "@nguirim/core";
import {
  startReceive as coreStartReceive,
  startSend as coreStartSend,
  networkError,
  TransferError as TransferErr,
  type TransportEnv,
} from "@nguirim/core";
import { ErrorCode } from "@nguirim/shared";
import { senderTimeouts, startReceive, startSend } from "../../src/transport/transport.env.ts";
import { startRelay, streamOf, withTransport } from "./transport.harness.ts";

const relay = startRelay();
const defaults = { ...senderTimeouts };
afterEach(() => Object.assign(senderTimeouts, defaults));
afterAll(() => relay.stop());

const offer = { kind: "text" as const, name: "msg", fileCount: 1, bytes: 4 };
const payload = () => streamOf(Uint8Array.of(1, 2, 3, 4));

describe("sender waits", () => {
  test("receiver never confirms done: sender fails NETWORK after the done wait", async () => {
    senderTimeouts.doneWaitMs = 200; // test-only
    const sender = await startSend({ server: relay.url });
    const sending = withTransport("ws", () => sender.transfer(offer, payload));
    const receiver = await startReceive({ server: relay.url, code: sender.code });
    let release = () => {};
    const accepted = withTransport("ws", () =>
      receiver.accept(async (plain) => {
        await new Response(plain).arrayBuffer(); // got everything, then hangs before done
        await new Promise<void>((r) => {
          release = r;
        });
      }),
    );
    const t0 = performance.now();
    const err = (await sending.catch((e) => e)) as TransferError;
    expect(err.code).toBe("NETWORK");
    expect(err.message).toContain("never confirmed");
    expect(performance.now() - t0).toBeLessThan(2000);
    release();
    await accepted.catch(() => undefined); // the room is gone by now
  });

  test("receiver never answers the offer: sender fails with a clear error", async () => {
    senderTimeouts.answerWaitMs = 200; // test-only
    const sender = await startSend({ server: relay.url });
    const sending = sender.transfer(offer, payload);
    const receiver = await startReceive({ server: relay.url, code: sender.code });
    const err = (await sending.catch((e) => e)) as TransferError;
    expect(err.code).toBe("NETWORK");
    expect(err.message).toBe("The receiver never answered — run send again.");
    expect(receiver.offer.bytes).toBe(4);
  });

  test("receiver aborts before answering: sender gets REJECTED at once", async () => {
    const sender = await startSend({ server: relay.url });
    const sending = sender.transfer(offer, payload);
    const ctl = new AbortController();
    await startReceive({ server: relay.url, code: sender.code, signal: ctl.signal });
    const t0 = performance.now();
    ctl.abort();
    await expect(sending).rejects.toMatchObject({ code: ErrorCode.REJECTED });
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

/** test-only: in-process "LAN" whose send fails at once and whose receive never yields data. */
const brokenLan: TransportEnv = {
  openSocket: () => {
    throw new Error("test-only: WebSocket not used");
  },
  lan: {
    listen: async () => ({
      hints: [{ host: "test.invalid", port: 1 }],
      selected: Promise.resolve("sock"),
      close: () => undefined,
    }),
    dial: async () => "sock",
    send: async (_s, wire) => {
      await wire.cancel();
      throw networkError("test-only LAN send (connection closed)");
    },
    receive: () => new ReadableStream<Uint8Array>(),
  },
};

/** Sender and receiver over `brokenLan`; the receiver's sink runs `sink` instead of reading. */
async function brokenTransfer(sink: () => Promise<void>) {
  const sender = await coreStartSend({ server: relay.url, env: brokenLan });
  const sending = sender.transfer(offer, payload).then(
    (): TransferError | null => null,
    (e) => e as TransferError,
  );
  const receiver = await coreStartReceive({ server: relay.url, code: sender.code, env: brokenLan });
  const accepted = receiver.accept(sink).catch(() => undefined); // the receiver's own failure is not under test
  return { sending, accepted };
}

describe("sender after a transport failure", () => {
  test("waits for the receiver's sealed reason and reports its code", async () => {
    const t = await brokenTransfer(async () => {
      await Bun.sleep(300);
      throw new TransferErr(ErrorCode.UNSAFE_ARCHIVE, "test-only sink failure");
    });
    expect((await t.sending)?.code).toBe(ErrorCode.UNSAFE_ARCHIVE);
    await t.accepted;
  });

  test("no reason arrives: reports the transport error after failReasonWaitMs", async () => {
    senderTimeouts.failReasonWaitMs = 300; // test-only
    let release = () => {};
    const t0 = performance.now();
    const t = await brokenTransfer(
      () =>
        new Promise<void>((r) => {
          release = r;
        }),
    );
    const err = await t.sending;
    const waited = performance.now() - t0;
    expect(err?.code).toBe("NETWORK");
    expect(String((err?.cause as Error | undefined)?.message)).toContain("test-only LAN send");
    expect(waited).toBeGreaterThanOrEqual(300);
    expect(waited).toBeLessThan(1500);
    release();
    await t.accepted;
  });
});

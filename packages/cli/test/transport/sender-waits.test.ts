import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { ErrorCode } from "@nguirim/shared";
import { senderTimeouts, startReceive, startSend } from "../../src/transport/session.service.ts";
import type { TransferError } from "../../src/transport/transfer.error.ts";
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

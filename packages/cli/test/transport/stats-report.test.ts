import { afterAll, describe, expect, test } from "bun:test";
import { startReceive, startSend } from "../../src/transport/session.service.ts";
import { startRelay, streamOf, withTransport } from "./transport.harness.ts";

const relay = startRelay();
afterAll(() => relay.stop());

const bytes = Uint8Array.of(1, 2, 3, 4, 5);
const offer = { kind: "files" as const, name: "f", fileCount: 1, bytes: bytes.length };

async function transfer(via: "ws" | "http") {
  const sender = await startSend({ server: relay.url });
  const sending = withTransport(via, () => sender.transfer(offer, () => streamOf(bytes)));
  const receiver = await startReceive({ server: relay.url, code: sender.code });
  await withTransport(via, () =>
    receiver.accept(async (plain) => {
      await new Response(plain).arrayBuffer();
    }),
  );
  await sending;
}

describe("sender stats report", () => {
  test("a finished transfer reports kind, transport and relayed bytes to the relay", async () => {
    await transfer("ws");
    await transfer("http");
    const x = relay.stats.snapshot(0);
    expect(x.transfers).toMatchObject({ total: 2, files: 2, failed: 0 });
    expect(x.transport).toMatchObject({ ws: 1, http: 1 });
    expect(x.bytes.relay).toBeGreaterThan(bytes.length * 2); // sealed frames/chunks, counted by the relay
  });

  test("a relay that rejects the report body does not fail the sender", async () => {
    // Old relays ignore DELETE bodies; emulate one that answers 400 to any DELETE with a body.
    const seen: { method: string; type: string | null; body: string }[] = [];
    const old = Bun.serve({
      port: 0,
      fetch: async (req) => {
        seen.push({
          method: req.method,
          type: req.headers.get("content-type"),
          body: await req.text(),
        });
        return new Response("nope", { status: 400 });
      },
    });
    try {
      const { RoomClient } = await import("../../src/transport/mailbox.client.ts");
      const room = new RoomClient(new URL(`http://127.0.0.1:${old.port}`), "x", "t", "send");
      const ok = await room.remove({ ok: false });
      expect(ok).toBe(false);
      expect(seen).toEqual([{ method: "DELETE", type: "application/json", body: '{"ok":false}' }]);
    } finally {
      await old.stop(true);
    }
  });
});

/** SocketMailbox: every peer line is validated; junk fails the mailbox with a code, never a raw throw. */

import { afterEach, describe, expect, test } from "bun:test";
import { connect, createServer, type Server, type Socket } from "node:net";
import { MAX_MAILBOX_MESSAGE } from "@nguirim/shared";
import { parseMailboxLine, SocketMailbox } from "../../src/offline/socket.mailbox.ts";

const Y = Buffer.alloc(32, 7).toString("base64");

describe("parseMailboxLine", () => {
  test("accepts the four plain message shapes", () => {
    expect(parseMailboxLine(JSON.stringify({ t: "pake", sid: Y, y: Y }))).toEqual({
      t: "pake",
      sid: Y,
      y: Y,
    });
    expect(parseMailboxLine(JSON.stringify({ t: "pake", y: Y }))).toEqual({ t: "pake", y: Y });
    expect(parseMailboxLine(JSON.stringify({ t: "confirm", mac: Y }))).toEqual({
      t: "confirm",
      mac: Y,
    });
    expect(parseMailboxLine('{"t":"abort","code":"WRONG_CODE"}')).toEqual({
      t: "abort",
      code: "WRONG_CODE",
    });
    expect(parseMailboxLine(JSON.stringify({ t: "sealed", seq: 0, ct: Y }))).toEqual({
      t: "sealed",
      seq: 0,
      ct: Y,
    });
  });

  test("drops extra fields", () => {
    expect(parseMailboxLine(JSON.stringify({ t: "confirm", mac: Y, x: 1 }))).toEqual({
      t: "confirm",
      mac: Y,
    });
  });

  test.each([
    ["not JSON", "garbage"],
    ["array", "[1,2]"],
    ["null", "null"],
    ["unknown t", '{"t":"hello"}'],
    ["pake without y", '{"t":"pake"}'],
    ["pake y not base64", '{"t":"pake","y":"!!notb64!!"}'],
    ["pake sid not a string", JSON.stringify({ t: "pake", sid: 5, y: Y })],
    ["confirm mac a number", '{"t":"confirm","mac":3}'],
    ["abort without code", '{"t":"abort"}'],
    ["sealed negative seq", JSON.stringify({ t: "sealed", seq: -1, ct: Y })],
    ["sealed fractional seq", JSON.stringify({ t: "sealed", seq: 1.5, ct: Y })],
    ["sealed ct bad padding", '{"t":"sealed","seq":0,"ct":"abc"}'],
  ])("rejects %s", (_, line) => {
    expect(parseMailboxLine(line)).toBeNull();
  });
});

describe("SocketMailbox over a real socket", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  /** A connected pair: our mailbox side and the raw peer socket. */
  async function pair(): Promise<{ mb: SocketMailbox; peer: Socket }> {
    let accept!: (s: Socket) => void;
    const peerP = new Promise<Socket>((resolve) => {
      accept = resolve;
    });
    const srv = createServer((s) => accept(s));
    server = srv;
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const { port } = srv.address() as { port: number };
    const sock = connect({ host: "127.0.0.1", port });
    await new Promise((r) => sock.once("connect", r));
    return { mb: new SocketMailbox(sock, "send", "sapi"), peer: await peerP };
  }

  test("delivers lines split across writes in order, and posts JSON lines", async () => {
    const { mb, peer } = await pair();
    const line = `${JSON.stringify({ t: "pake", y: Y })}\n${JSON.stringify({ t: "confirm", mac: Y })}\n`;
    peer.write(line.slice(0, 10));
    await Bun.sleep(10);
    peer.write(line.slice(10));
    expect(await mb.next()).toEqual({ t: "pake", y: Y });
    expect(await mb.next()).toEqual({ t: "confirm", mac: Y });
    const got = new Promise<string>((r) => peer.once("data", (d) => r(d.toString())));
    await mb.post({ t: "abort", code: "WRONG_CODE" });
    expect(await got).toBe('{"t":"abort","code":"WRONG_CODE"}\n');
    mb.close();
  });

  test("a malformed line before confirm is WRONG_CODE and closes the socket", async () => {
    const { mb, peer } = await pair();
    const closed = new Promise((r) => peer.once("close", r));
    peer.write(`${JSON.stringify({ t: "pake", y: Y })}\ngarbage\n`);
    expect(await mb.next()).toEqual({ t: "pake", y: Y }); // queued before the junk
    await expect(mb.next()).rejects.toMatchObject({ code: "WRONG_CODE" });
    await closed;
  });

  test("a malformed line after the peer's confirm is INTEGRITY", async () => {
    const { mb, peer } = await pair();
    peer.write(`${JSON.stringify({ t: "confirm", mac: Y })}\n{"t":"sealed","seq":"x"}\n`);
    await mb.next();
    await expect(mb.next()).rejects.toMatchObject({ code: "INTEGRITY" });
  });

  test("a line over MAX_MAILBOX_MESSAGE without a newline is rejected", async () => {
    const { mb, peer } = await pair();
    peer.write("a".repeat(MAX_MAILBOX_MESSAGE + 1));
    await expect(mb.next()).rejects.toMatchObject({ code: "WRONG_CODE" });
  });

  test("an oversized complete line is rejected", async () => {
    const { mb, peer } = await pair();
    const big = JSON.stringify({ t: "sealed", seq: 0, ct: "A".repeat(MAX_MAILBOX_MESSAGE) });
    peer.write(`${big}\n`);
    await expect(mb.next()).rejects.toMatchObject({ code: "WRONG_CODE" });
  });

  test("invalid UTF-8 is just a malformed line", async () => {
    const { mb, peer } = await pair();
    peer.write(new Uint8Array([0xff, 0xfe, 0x0a]));
    await expect(mb.next()).rejects.toMatchObject({ code: "WRONG_CODE" });
  });

  test("peer close is NETWORK; post after close fails with NETWORK", async () => {
    const { mb, peer } = await pair();
    peer.destroy();
    await expect(mb.next()).rejects.toMatchObject({ code: "NETWORK" });
    mb.close();
    await expect(mb.post({ t: "confirm", mac: Y })).rejects.toMatchObject({ code: "NETWORK" });
  });

  test("user abort fails next() and aborts the signal", async () => {
    const ctl = new AbortController();
    const { mb: plain } = await pair();
    const sock = (plain as unknown as { socket: Socket }).socket; // test-only: reuse the socket
    const mb = new SocketMailbox(sock, "receive", "sapi", ctl.signal);
    ctl.abort();
    expect(mb.signal.aborted).toBe(true);
    await expect(mb.next()).rejects.toMatchObject({ code: "NETWORK" });
    plain.close();
  });
});

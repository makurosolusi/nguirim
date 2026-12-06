import { afterAll, describe, expect, test } from "bun:test";
import { startReceive, startSend, type TransferEvent, type TransportEnv } from "@nguirim/core";
import { cliTransportEnv } from "../../src/transport/transport.env.ts";
import {
  collect,
  random,
  startRelay,
  streamOf,
  viaOf,
  withTransport,
} from "./transport.harness.ts";

const relay = startRelay();
afterAll(() => relay.stop());

/** A browser-like environment: no LAN, no forced transport, only a socket factory. */
const relayOnly: TransportEnv = { openSocket: cliTransportEnv.openSocket };

async function roundTrip(sendEnv: TransportEnv, recvEnv: TransportEnv, data: Uint8Array) {
  const events: TransferEvent[] = [];
  const sender = await startSend({ server: relay.url, env: sendEnv });
  const offer = { kind: "files" as const, name: "f", fileCount: 1, bytes: data.length };
  const sending = sender.transfer(offer, () => streamOf(data));
  sending.catch(() => undefined); // awaited below unless the receiver fails first
  const receiver = await startReceive({
    server: relay.url,
    code: sender.code,
    env: recvEnv,
    onEvent: (e) => events.push(e),
  });
  let got: Uint8Array = new Uint8Array(0);
  await receiver.accept(async (plain) => {
    got = await collect(plain);
  });
  await sending;
  return { got, via: viaOf(events) };
}

describe("TransportEnv", () => {
  test("defaults (no lan, no forced transport) go over the relay WebSocket", async () => {
    const data = random(100_000);
    const r = await roundTrip(relayOnly, relayOnly, data);
    expect(r.via).toEqual(["ws"]);
    expect(Buffer.compare(r.got, data)).toBe(0);
  });

  test("a sender without LAN still reaches a CLI receiver that has it", async () => {
    const data = random(1000);
    const r = await withTransport(undefined, () => roundTrip(relayOnly, cliTransportEnv, data));
    expect(r.via).toEqual(["ws"]);
    expect(Buffer.compare(r.got, data)).toBe(0);
  });

  test("forcing LAN without a LAN capability fails instead of falling back", async () => {
    const forcedLan: TransportEnv = { ...relayOnly, forcedTransport: () => "lan" };
    const err = await roundTrip(relayOnly, forcedLan, random(10)).catch((e) => e);
    expect(err.code).toBe("NETWORK");
  });
});

import { expect, test } from "bun:test";
import { BRIDGE_PROTOCOL_VERSION, type BridgeEvent } from "../src/index.ts";

test("ready event carries the protocol version", () => {
  const ready: BridgeEvent = { t: "ready", v: BRIDGE_PROTOCOL_VERSION, version: "0.0.0" };
  expect(JSON.parse(JSON.stringify(ready)).v).toBe(1);
});

import { expect, test } from "bun:test";
import { BRIDGE_PROTOCOL_VERSION as CORE_VERSION } from "@nguirim/core";
import { BRIDGE_PROTOCOL_VERSION, BridgeError, createBridgeHub } from "../src/bridge.hub.ts";
import { REINSTALL, STOPPED } from "../src/desktop.messages.ts";
import { fakeIpc, tick } from "./fake.ipc.ts";

test("the UI's protocol version is core's", () => {
  expect(BRIDGE_PROTOCOL_VERSION).toBe(CORE_VERSION);
});

test("start sends the command line, swallows ready, routes events by id and ends at done", async () => {
  const f = fakeIpc((c) =>
    c.t === "send" ? [{ t: "code", code: "sapi-kuda-kerbau", offline: false }] : [],
  );
  let n = 0;
  const hub = await createBridgeHub(f.ipc, () => `t${++n}`);
  const a: string[] = [];
  const b: string[] = [];
  const run = await hub.start("", { t: "send", text: "hi", offline: false }, (ev) => a.push(ev.t));
  await hub.start("https://relay.test", { t: "probe" }, (ev) => b.push(ev.t));
  await tick();
  expect(f.calls[0]).toEqual({
    cmd: "transfer_start",
    args: { id: "t1", server: "", commandLine: '{"t":"send","text":"hi","offline":false}' },
  });
  expect(a).toEqual(["code"]);
  expect(b).toEqual([]);
  f.emit("bridge", { id: "t1", line: "42" }); // not an event object: dropped
  f.emit("bridge", { id: "t1", line: "{oops" });
  expect(a).toEqual(["code"]);
  f.line("t1", { t: "done" });
  f.line("t1", { t: "event", e: { type: "waiting" } }); // after done: ignored
  f.line("t1", "not json at all" as never);
  f.emit("bridge", { id: "t1", line: "null" });
  f.emit("bridge", { id: "t1", line: "[1,2]" });
  expect(a).toEqual(["code", "done"]);
  await run.write({ t: "cancel" });
  expect(f.writes()).toEqual([{ t: "cancel" }]);
});

test("a different protocol version ends the run with the reinstall sentence and cancels", async () => {
  const f = fakeIpc(() => [{ t: "probe", multicast: "ok", listen: "ok" }], 2);
  const hub = await createBridgeHub(f.ipc, () => "y");
  const got: unknown[] = [];
  await hub.start("", { t: "probe" }, (ev) => got.push(ev));
  await tick();
  expect(got).toEqual([{ t: "error", code: "BAD_COMMAND", message: REINSTALL, fatal: true }]);
  expect(f.writes()).toEqual([{ t: "cancel" }]);
});

test("an exit without done or error reads as a crash; non-fatal errors pass through", async () => {
  const f = fakeIpc();
  const hub = await createBridgeHub(f.ipc, () => "z");
  const got: unknown[] = [];
  await hub.start("", { t: "probe" }, (ev) => got.push(ev));
  await tick();
  f.line("z", { t: "error", code: "BAD_COMMAND", message: "accept before offer", fatal: false });
  f.emit("bridge-exit", { id: "z", code: 1 });
  f.emit("bridge-exit", { id: "z", code: 1 }); // the run is gone: nothing more
  expect(got).toEqual([
    { t: "error", code: "BAD_COMMAND", message: "accept before offer", fatal: false },
    { t: "error", code: "BAD_COMMAND", message: STOPPED, fatal: true },
  ]);
});

test("request resolves with the wanted event and rejects with a BridgeError", async () => {
  const f = fakeIpc((c) =>
    c.t === "plan"
      ? [{ t: "plan", items: [], bytes: 0, fileCount: 0 }]
      : [{ t: "error", code: "NETWORK", message: "no route", fatal: true }],
  );
  const hub = await createBridgeHub(f.ipc);
  const plan = await hub.request("", { t: "plan", paths: ["/a"] }, "plan");
  expect(plan.t).toBe("plan");
  const err = await hub.request("", { t: "probe" }, "probe").catch((e: unknown) => e);
  expect(err).toBeInstanceOf(BridgeError);
  expect((err as BridgeError).event.code).toBe("NETWORK");
});

test("a sidecar that cannot start rejects with the command and id in the message", async () => {
  const f = fakeIpc();
  f.failStart();
  const hub = await createBridgeHub(f.ipc, () => "q");
  const err = await hub.start("", { t: "probe" }, () => undefined).catch((e: Error) => e);
  expect(String(err)).toContain("start bridge probe (q)");
  expect(String(err)).toContain("sidecar missing");
});

import { expect, test } from "bun:test";
import type { BridgeEvent } from "@nguirim/core";
import { createBridgeHub } from "../src/bridge.hub.ts";
import { NO_INTERNET, TEXT_TOO_LONG } from "../src/desktop.messages.ts";
import type { RecentEntry } from "../src/recent.store.ts";
import { BUSY, createSend } from "../src/send.controller.ts";
import type { Settings } from "../src/settings.store.ts";
import { fakeIpc, fakeView, settingsOf, tick } from "./fake.ipc.ts";

const PLAN: BridgeEvent = {
  t: "plan",
  items: [
    { path: "/d/a.jpg", name: "a.jpg", kind: "file", bytes: 2048, fileCount: 1 },
    { path: "/d/pics", name: "pics", kind: "dir", bytes: 3 * 1024 * 1024, fileCount: 12 },
  ],
  bytes: 0,
  fileCount: 0,
};

async function setup(answer: (c: { t: string }) => BridgeEvent[], s: Partial<Settings> = {}) {
  const f = fakeIpc((c) => (c.t === "plan" ? [PLAN] : answer(c)));
  const v = fakeView();
  const recent: RecentEntry[] = [];
  const send = createSend({
    ipc: f.ipc,
    hub: await createBridgeHub(f.ipc),
    view: v.view,
    settings: () => settingsOf(s),
    addRecent: (e) => void recent.push(e),
    now: () => 1000,
  });
  return { f, v, send, recent };
}

test("added paths are listed at once, then measured by a plan bridge", async () => {
  const { f, v, send } = await setup(() => []);
  send.add(["/d/a.jpg", "/d/pics"]);
  expect(v.rows().map((r) => r.size)).toEqual(["…", "…"]);
  expect(v.texts.picked).toBe("Measuring…");
  await tick();
  expect(f.started()[0]).toEqual({ t: "plan", paths: ["/d/a.jpg", "/d/pics"] });
  expect(v.rows()).toEqual([
    { name: "a.jpg", kind: "image", size: "2.0 KB", title: "/d/a.jpg" },
    { name: "pics", kind: "dir", size: "3.0 MB · 12 files", title: "/d/pics" },
  ]);
  expect(v.texts.picked).toBe("13 files · 3.0 MB");
  expect(v.shown.picked).toBe(true);
  send.add(["/d/a.jpg"]); // already measured: no second plan
  await tick();
  expect(f.started()).toHaveLength(1);
  send.remove(0);
  expect(v.rows().map((r) => r.name)).toEqual(["a.jpg"]);
});

test("send: code with link and QR, then progress, done summary and a recent entry without the code", async () => {
  const { f, v, send, recent } = await setup(
    () => [{ t: "code", code: "sapi-kuda-kerbau", offline: false }],
    { relayUrl: "https://relay.test" },
  );
  send.add(["/d/a.jpg", "/d/pics"]);
  await tick();
  send.sendFiles();
  expect(v.last()).toBe("send-creating");
  await tick();
  expect(f.started()[1]).toEqual({ t: "send", paths: ["/d/a.jpg", "/d/pics"], offline: false });
  expect(v.last()).toBe("send-waiting");
  expect(v.texts.code).toBe("sapi-kuda-kerbau");
  expect(v.texts.link).toBe("https://relay.test/app/#sapi-kuda-kerbau");
  expect(v.texts.__qr).toBe(v.texts.link);
  expect(v.shown["share-link"]).toBe(true);
  expect(send.copyCode()).toBe(true);
  expect(v.copied).toEqual(["sapi-kuda-kerbau"]);
  const id = f.ids()[1] ?? "";
  f.line(id, { t: "event", e: { type: "connected" } });
  expect(v.last()).toBe("send-connected");
  expect(send.copyCode()).toBe(false);
  f.line(id, { t: "event", e: { type: "transport", via: "lan" } });
  expect(v.last()).toBe("send-sending");
  f.line(id, { t: "done", via: "lan" });
  expect(v.last()).toBe("send-done");
  expect(v.texts["send-done"]).toBe("Sent 13 files (3.0 MB).");
  expect(recent).toEqual([
    { dir: "sent", name: "a.jpg and 1 more", bytes: 3147776, fileCount: 13, via: "lan", at: 1000 },
  ]);
  expect(JSON.stringify(recent)).not.toContain("sapi");
  expect(v.rows()).toEqual([]); // the list starts fresh for the next send
  expect(v.shown.picked).toBe(false);
});

test("an offline code hides the relay link; Esc cancels while waiting", async () => {
  const { f, v, send } = await setup(
    () => [{ t: "code", code: "sapi-kuda-kerbau", offline: true }],
    {
      offline: true,
    },
  );
  send.sendText("hello");
  await tick();
  expect(f.started()[0]).toEqual({ t: "send", text: "hello", offline: true });
  expect(v.shown["share-link"]).toBe(false);
  expect(v.texts.link).toBe("");
  expect(send.escape()).toBe(true);
  expect(f.writes()).toEqual([{ t: "cancel" }]);
  send.add(["/x"]);
  expect(v.toasts).toContain(BUSY);
  f.line(f.ids()[0] ?? "", { t: "done", cancelled: true });
  expect(v.last()).toBe("send-idle");
  expect(send.escape()).toBe(false);
});

test("errors: declined, no internet, text too long, and a sidecar that will not start", async () => {
  const declined = await setup(() => [{ t: "done", declined: true }]);
  declined.send.sendText("hi");
  await tick();
  expect(declined.v.texts["send-error"]).toBe("The receiver declined the transfer.");
  const offline = await setup(() => [{ t: "error", code: "NETWORK", message: "x", fatal: true }]);
  offline.send.sendText("hi");
  await tick();
  expect(offline.v.last()).toBe("send-error");
  expect(offline.v.texts["send-error"]).toBe(NO_INTERNET);
  offline.send.sendText("x".repeat(1024 * 1024 + 1));
  expect(offline.v.toasts).toContain(TEXT_TOO_LONG);
  offline.send.sendText("");
  expect(offline.v.focused).toContain("#send-text");
  const broken = await setup(() => []);
  broken.f.failStart();
  broken.send.sendText("hi");
  await tick();
  expect(broken.v.texts["send-error"]).toContain("could not start");
});

test("a failed plan drops the unmeasurable paths and shows the bridge's sentence", async () => {
  const f = fakeIpc((c) =>
    c.t === "plan"
      ? [{ t: "error", code: "BAD_REQUEST", message: "/gone does not exist.", fatal: true }]
      : [],
  );
  const v = fakeView();
  const send = createSend({
    ipc: f.ipc,
    hub: await createBridgeHub(f.ipc),
    view: v.view,
    settings: () => settingsOf(),
    addRecent: () => undefined,
  });
  send.add(["/gone"]);
  await tick();
  expect(v.rows()).toEqual([]);
  expect(v.toasts).toEqual(["/gone does not exist."]);
  f.results.pick_files = ["/picked.txt"];
  send.pickFiles();
  await tick();
  expect(f.started().at(-1)).toEqual({ t: "plan", paths: ["/picked.txt"] });
});

test("Esc while the code is being created cancels as soon as the bridge exists", async () => {
  const { f, send } = await setup(() => []);
  send.sendText("hi");
  expect(send.escape()).toBe(true);
  await tick();
  expect(f.writes()).toEqual([{ t: "cancel" }]);
});

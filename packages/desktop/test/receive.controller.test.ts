import { expect, test } from "bun:test";
import type { BridgeEvent } from "@nguirim/core";
import { createBridgeHub } from "../src/bridge.hub.ts";
import { createReceive } from "../src/receive.controller.ts";
import type { RecentEntry } from "../src/recent.store.ts";
import type { Settings } from "../src/settings.store.ts";
import { fakeIpc, fakeView, settingsOf, tick } from "./fake.ipc.ts";

const FILES: BridgeEvent = {
  t: "offer",
  offer: { kind: "files", name: "photos", fileCount: 3, bytes: 5 * 1024 * 1024 },
};

async function setup(answer: (c: { t: string }) => BridgeEvent[], s: Partial<Settings> = {}) {
  const f = fakeIpc(answer);
  const v = fakeView();
  const recent: RecentEntry[] = [];
  const receive = createReceive({
    ipc: f.ipc,
    hub: await createBridgeHub(f.ipc),
    view: v.view,
    settings: () => settingsOf(s),
    addRecent: (e) => void recent.push(e),
    now: () => 7,
  });
  return { f, v, receive, recent };
}

test("a mistyped code shows the did-you-mean hint and starts nothing", async () => {
  const { f, v, receive } = await setup(() => []);
  await receive.receive("sapi-kuda-zzzzzz");
  expect(f.started()).toEqual([]);
  expect(v.hints.at(-1)).toEqual({ tone: "error", text: "Unknown word 'zzzzzz'." });
  expect(v.focused).toEqual(["#code-input"]);
  await receive.receive("  ");
  expect(v.toasts).toEqual(["Type the code from the sending device first."]);
});

test("offer → Accept → done: normalized code, Downloads folder, summary, reveal and recent", async () => {
  const { f, v, receive, recent } = await setup(() => [FILES]);
  await receive.receive("Sapi Kuda Kerbau");
  await tick();
  expect(f.started()).toEqual([
    { t: "receive", code: "sapi-kuda-kerbau", dest: "/home/me/Downloads", offline: false },
  ]);
  expect(v.last()).toBe("receive-offer");
  expect(v.texts["offer-meta"]).toBe("3 files · 5.0 MB");
  expect(v.texts.dest).toBe("/home/me/Downloads");
  receive.accept();
  receive.accept(); // a second press does nothing
  expect(f.writes()).toEqual([{ t: "accept" }]);
  expect(v.last()).toBe("receive-receiving");
  const id = f.ids()[0] ?? "";
  f.line(id, { t: "event", e: { type: "transport", via: "ws" } });
  f.line(id, { t: "done", via: "ws", items: ["/home/me/Downloads/photos"] });
  expect(v.last()).toBe("receive-done");
  expect(v.texts["receive-done"]).toBe("Saved photos (5.0 MB) in Downloads.");
  expect(v.summaries).toEqual([["receive", "photos", 5 * 1024 * 1024]]);
  receive.reveal();
  receive.openFolder();
  expect(f.calls.filter((c) => c.cmd === "reveal" || c.cmd === "open_folder")).toEqual([
    { cmd: "reveal", args: { path: "/home/me/Downloads/photos" } },
    { cmd: "open_folder", args: { path: "/home/me/Downloads" } },
  ]);
  expect(recent).toEqual([
    {
      dir: "received",
      name: "photos",
      bytes: 5 * 1024 * 1024,
      fileCount: 3,
      via: "ws",
      at: 7,
      items: ["/home/me/Downloads/photos"],
    },
  ]);
});

test("small text is accepted without asking and shown", async () => {
  const { f, v, receive } = await setup(() => [
    { t: "offer", offer: { kind: "text", name: "text", fileCount: 1, bytes: 5 } },
  ]);
  await receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(f.writes()).toEqual([{ t: "accept" }]);
  f.line(f.ids()[0] ?? "", { t: "done", text: "hello" });
  expect(v.last()).toBe("receive-text");
  expect(v.texts["received-text"]).toBe("hello");
  receive.copyText();
  expect(v.copied).toEqual(["hello"]);
});

test("Decline (or Esc) answers once, goes back, and ignores the old run's events", async () => {
  const { f, v, receive } = await setup(() => [FILES], { downloadDir: "/data/in" });
  await receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(f.started()[0]?.dest).toBe("/data/in");
  expect(receive.escape()).toBe(true);
  expect(f.writes()).toEqual([{ t: "decline" }]);
  expect(v.last()).toBe("receive-idle");
  f.line(f.ids()[0] ?? "", { t: "error", code: "INTERNAL", message: "late", fatal: true });
  expect(v.last()).toBe("receive-idle");
  expect(receive.escape()).toBe(false);
});

test("Change on the Receive screen puts the chosen folder into the receive command", async () => {
  const { f, v, receive } = await setup(() => [FILES], { downloadDir: "/data/in" });
  await receive.showDest();
  expect(v.texts.dest).toBe("/data/in");
  f.results.pick_dest = "/mnt/usb";
  await receive.changeDest();
  expect(v.texts.dest).toBe("/mnt/usb");
  await receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(f.started()[0]?.dest).toBe("/mnt/usb");
  expect(v.texts.dest).toBe("/mnt/usb"); // the offer card shows it read-only
  receive.notification("someone-else", "accept");
  expect(f.writes()).toEqual([]);
  receive.notification(f.ids()[0] ?? "", "accept");
  expect(f.writes()).toEqual([{ t: "accept" }]);
});

test("Esc while joining cancels even before the bridge has printed anything", async () => {
  const { f, receive } = await setup(() => []);
  const started = receive.receive("sapi-kuda-kerbau");
  expect(receive.escape()).toBe(true);
  await started;
  await tick();
  expect(f.writes()).toEqual([{ t: "cancel" }]);
});

test("offer names lose control and bidi characters; a done without an offer does not throw", async () => {
  const evil: BridgeEvent = {
    t: "offer",
    offer: { kind: "files", name: "invoice\u202egnp.exe\u0007", fileCount: 1, bytes: 10 },
  };
  const { f, v, receive } = await setup(() => [evil]);
  await receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(v.texts.offer).toBe("invoicegnp.exe");
  const bare = await setup(() => [{ t: "done", items: ["/home/me/Downloads/x.bin"] }]);
  await bare.receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(bare.v.last()).toBe("receive-done");
  expect(bare.v.texts["receive-done"]).toBe("Saved x.bin (0 B) in Downloads.");
  expect(f.ids()).toHaveLength(1);
});

test("bridge errors become web sentences; disk space keeps the bridge's own", async () => {
  const wrong = await setup(() => [{ t: "error", code: "WRONG_CODE", message: "x", fatal: true }]);
  await wrong.receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(wrong.v.texts["receive-error"]).toBe(
    "Wrong code — check it and ask the sender to send again.",
  );
  const disk = await setup(() => [
    FILES,
    { t: "error", code: "TOO_LARGE", message: "Not enough free disk space.", fatal: true },
  ]);
  await disk.receive.receive("sapi-kuda-kerbau");
  await tick();
  expect(disk.v.texts["receive-error"]).toBe("Not enough free disk space.");
});

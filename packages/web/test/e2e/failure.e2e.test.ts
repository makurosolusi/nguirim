// e2e table (plan §6), failure rows: wrong code, integrity failure per download tier, reduced capability.
// Tier a (save picker) is not automatable headless (no one answers the picker); see the report/README.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WORDLIST } from "@nguirim/shared";
import { BLOB_CAP_BYTES } from "../../src/app/download.service.ts";
import { TOO_BIG_FOR_BROWSER, TOO_LARGE_TO_SEND, webMessage } from "../../src/app/messages.ts";
import { TRANSPORT } from "../../src/app/progress.view.ts";
import {
  act,
  COUNT_BLOB_URLS,
  FLIP_WS_BYTE,
  NO_PICKER,
  NO_SW,
  NO_THROTTLE,
  openApp,
  setFiles,
  slot,
  WS_CLOSED,
  waitView,
  webReceive,
  webSend,
} from "./app.page.ts";
import { Browser, chromeAvailable, type Page } from "./browser.harness.ts";
import { buildWeb } from "./dist.server.ts";
import { cliSend, killClis, type Relay, sha256, startRelay } from "./relay.server.ts";

const T = 60_000;
let relay: Relay;
/** Receiving device. */
let rx: Browser;
/** Sending device: another tab of the same Chrome (core's relay fetches bypass its HTTP cache). */
let tx: Browser;
let work: string;

beforeAll(async () => {
  if (!chromeAvailable) return;
  await buildWeb();
  relay = await startRelay();
  rx = await Browser.launch(NO_THROTTLE);
  tx = rx;
  work = mkdtempSync(join(tmpdir(), "nguirim-web-fail-"));
}, T);
afterAll(async () => {
  await rx?.close();
  await relay?.stop();
  if (work) rmSync(work, { recursive: true, force: true });
}, 20_000);
afterEach(killClis);

const noCsp = async (...ps: Page[]) => {
  for (const p of ps) expect(await p.cspViolations()).toEqual([]);
};
const random = (n: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65_536)
    out.set(crypto.getRandomValues(new Uint8Array(Math.min(65_536, n - i))), i);
  return out;
};
function fixture(name: string, bytes: Uint8Array): string {
  const d = join(work, crypto.randomUUID().slice(0, 8));
  mkdirSync(d);
  writeFileSync(join(d, name), bytes);
  return join(d, name);
}

test.skipIf(!chromeAvailable)(
  "wrong code: both sides show the sentence, the room is deleted",
  async () => {
    const sender = await openApp(tx, relay);
    const receiver = await openApp(rx, relay);
    const code = await webSend(sender, () => sender.type("#send-text", "secret"), "send-text");
    const [np, w2, w3] = code.split("-");
    const wrong = `${np}-${w2}-${WORDLIST.find((w) => w !== w3)}`;
    await webReceive(receiver, wrong);
    await waitView(receiver, "receive-error");
    await waitView(sender, "send-error");
    expect(await slot(receiver, "receive-error")).toBe(webMessage("WRONG_CODE", "receive"));
    expect(await slot(sender, "send-error")).toBe(webMessage("WRONG_CODE", "send"));
    const join_ = await fetch(`${relay.url}/v1/rooms/${np}/join`, { method: "POST" });
    expect(join_.status).toBe(404);
    expect(((await join_.json()) as { error: string }).error).toBe("ROOM_NOT_FOUND");
    await noCsp(sender, receiver);
  },
  T,
);

/** Web → web with one byte flipped in the sender's second WebSocket frame. */
async function corrupted(receiverInit: string[]) {
  const sender = await openApp(tx, relay, [NO_PICKER, FLIP_WS_BYTE]);
  const receiver = await openApp(rx, relay, receiverInit);
  const file = fixture("tampered.bin", random(3 * 1024 * 1024));
  const code = await webSend(sender, () => setFiles(sender, "#pick-files", [file]));
  await webReceive(receiver, code);
  await waitView(receiver, "receive-offer");
  rx.downloads.length = 0;
  await act(receiver, "save");
  await waitView(receiver, "receive-error");
  await waitView(sender, "send-error");
  expect(await slot(receiver, "receive-error")).toBe(webMessage("INTEGRITY", "receive"));
  expect(await slot(sender, "send-error")).toBe(webMessage("INTEGRITY", "send"));
  await noCsp(sender, receiver);
  return receiver;
}

test.skipIf(!chromeAvailable)(
  "integrity failure, tier b (SW): download marked failed, no file",
  async () => {
    const receiver = await corrupted([NO_PICKER]);
    expect(await receiver.eval("Boolean(navigator.serviceWorker.controller)")).toBe(true);
    expect((await rx.waitDownload(20_000)).state).toBe("canceled");
    await Bun.sleep(300);
    expect(readdirSync(rx.downloadDir).filter((f) => f.startsWith("tampered"))).toEqual([]);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "integrity failure, tier c (Blob): no object URL, no download",
  async () => {
    const receiver = await corrupted([NO_PICKER, NO_SW, COUNT_BLOB_URLS]);
    await Bun.sleep(300);
    expect(await receiver.eval("window.__blobUrls")).toBe(0);
    expect(rx.downloads).toEqual([]);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "reduced capability: no SW, no picker, WS closed → HTTP chunks + Blob tier",
  async () => {
    const body = random(1024 * 1024 + 3);
    const file = fixture("fallback.bin", body);
    const sender = await cliSend(relay, ["fallback.bin"], join(file, ".."));
    const receiver = await openApp(rx, relay, [NO_PICKER, NO_SW, WS_CLOSED]);
    await webReceive(receiver, sender.code);
    await waitView(receiver, "receive-offer");
    rx.downloads.length = 0;
    await act(receiver, "save");
    await waitView(receiver, "receive-done");
    expect(
      await receiver.eval(`document.querySelector('[data-text="transport"]').textContent`),
    ).toBe(TRANSPORT.http.label);
    expect((await rx.waitDownload(20_000)).state).toBe("completed");
    expect(sha256(new Uint8Array(readFileSync(join(rx.downloadDir, "fallback.bin"))))).toBe(
      sha256(body),
    );
    expect((await sender.done).exit).toBe(0);
    await noCsp(receiver);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "reduced capability: an offer over the Blob cap gets the too-big sentence",
  async () => {
    const file = fixture("huge.bin", new Uint8Array(0));
    await truncate(file, BLOB_CAP_BYTES + 1); // sparse: nothing is read, the offer is refused first
    const sender = await cliSend(relay, ["huge.bin"], join(file, ".."));
    const receiver = await openApp(rx, relay, [NO_PICKER, NO_SW]);
    await webReceive(receiver, sender.code);
    await waitView(receiver, "receive-offer");
    await act(receiver, "save");
    await waitView(receiver, "receive-error");
    expect(await slot(receiver, "receive-error")).toBe(TOO_BIG_FOR_BROWSER);
    expect((await sender.done).exit).not.toBe(0);
    await noCsp(receiver);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "over 2 GiB is refused before any room is created",
  async () => {
    const file = fixture("too-big.bin", new Uint8Array(0));
    await truncate(file, 2 * 1024 ** 3 + 1); // sparse: picking it reads nothing
    const sender = await openApp(tx, relay);
    await setFiles(sender, "#pick-files", [file]);
    await sender.waitFor(`!document.querySelector('[data-action="send-files"]').hidden`);
    await act(sender, "send-files");
    await waitView(sender, "send-error");
    expect(await slot(sender, "send-error")).toBe(TOO_LARGE_TO_SEND);
    expect(sender.requestsMatching(/\/v1\//)).toEqual([]);
    await noCsp(sender);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "Cancel while waiting for the receiver to accept deletes the room",
  async () => {
    const sender = await openApp(tx, relay);
    const receiver = await openApp(rx, relay);
    const file = fixture("cancel.bin", random(1000));
    const code = await webSend(sender, () => setFiles(sender, "#pick-files", [file]));
    await webReceive(receiver, code);
    await waitView(receiver, "receive-offer");
    await waitView(sender, "send-connected");
    expect(await slot(sender, "connected")).toBe("Waiting for the receiver to accept…");
    await act(sender, "cancel");
    await waitView(sender, "send-idle");
    // The sender's close deletes the room: the receiver's Save then fails, and a fresh join finds nothing.
    const mark = rx.downloads.length;
    await act(receiver, "save");
    await waitView(receiver, "receive-error");
    const np = code.split("-")[0];
    const again = await fetch(`${relay.url}/v1/rooms/${np}/join`, { method: "POST" });
    expect(again.status).toBe(404);
    // Any download the Save started must end canceled (a lingering .crdownload would otherwise pass).
    const terminal = () => {
      const last = new Map(rx.downloads.slice(mark).map((d) => [d.guid, d.state]));
      return [...last.values()];
    };
    await Bun.sleep(300); // late download events
    for (let i = 0; i < 100 && terminal().includes("inProgress"); i++) await Bun.sleep(100);
    expect(terminal().every((st) => st === "canceled")).toBe(true);
    expect(readdirSync(rx.downloadDir).filter((f) => f.startsWith("cancel"))).toEqual([]);
    await noCsp(sender, receiver);
  },
  T,
);

// e2e table (plan §6), happy paths: web↔CLI and web↔web through the real relay, under the real /app/ CSP.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wireBytes } from "@nguirim/core";
import {
  act,
  NO_THROTTLE,
  openApp,
  setFiles,
  slot,
  waitView,
  webReceive,
  webSend,
} from "./app.page.ts";
import { Browser, chromeAvailable, type Page } from "./browser.harness.ts";
import { buildWeb } from "./dist.server.ts";
import { cliReceive, cliSend, killClis, type Relay, sha256, startRelay } from "./relay.server.ts";

const T = 60_000;
let relay: Relay;
let browser: Browser;
let work: string;

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const bigRandom = (n: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65_536) out.set(random(Math.min(65_536, n - i)), i);
  return out;
};
const dir = (name: string) => {
  const d = join(work, `${name}-${crypto.randomUUID().slice(0, 6)}`);
  mkdirSync(d, { recursive: true });
  return d;
};
const hashFile = (p: string) => sha256(new Uint8Array(readFileSync(p)));

beforeAll(async () => {
  if (!chromeAvailable) return;
  await buildWeb();
  relay = await startRelay();
  browser = await Browser.launch(NO_THROTTLE);
  work = mkdtempSync(join(tmpdir(), "nguirim-web-e2e-"));
}, T);
afterAll(async () => {
  await browser?.close();
  await relay?.stop();
  if (work) rmSync(work, { recursive: true, force: true });
}, 20_000);
afterEach(killClis);

/** CSP row of the table: a whole transfer ran with zero violations on every page. */
async function expectNoCsp(...ps: Page[]) {
  for (const p of ps) expect(await p.cspViolations()).toEqual([]);
}

const app = () => openApp(browser, relay);

test.skipIf(!chromeAvailable)(
  "web → CLI: several files, then a folder; hashes match",
  async () => {
    const src = dir("src");
    const files = {
      "a.bin": bigRandom(3 * 1024 * 1024 + 7),
      "b.txt": new TextEncoder().encode("hello"),
    };
    for (const [n, b] of Object.entries(files)) writeFileSync(join(src, n), b);
    const page = await app();

    const code = await webSend(page, () =>
      setFiles(
        page,
        "#pick-files",
        Object.keys(files).map((n) => join(src, n)),
      ),
    );
    const out = dir("cli-out");
    const got = await cliReceive(relay, [code], out);
    expect(got.exit, got.err).toBe(0);
    for (const [n, b] of Object.entries(files)) expect(hashFile(join(out, n))).toBe(sha256(b));
    await waitView(page, "send-done");
    expect(await slot(page, "send-done")).toContain("2 files");

    const folder = join(src, "album");
    mkdirSync(join(folder, "sub"), { recursive: true });
    const nested = {
      "album/one.jpg": random(70_000),
      "album/sub/two.txt": new TextEncoder().encode("2"),
    };
    for (const [n, b] of Object.entries(nested)) writeFileSync(join(src, n), b);
    await act(page, "restart");
    const code2 = await webSend(page, () => setFiles(page, "#pick-folder", [folder]));
    const out2 = dir("cli-out");
    const got2 = await cliReceive(relay, [code2], out2);
    expect(got2.exit, got2.err).toBe(0);
    for (const [n, b] of Object.entries(nested)) expect(hashFile(join(out2, n))).toBe(sha256(b));
    await waitView(page, "send-done");
    await expectNoCsp(page);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "web → CLI: text arrives byte for byte; the web sender's close report reaches the relay",
  async () => {
    const stats = async () =>
      (await (await fetch(`${relay.url}/v1/stats`)).json()) as {
        transfers: { text: number };
        transport: { ws: number };
        bytes: { total: number };
      };
    const before = await stats();
    const page = await app();
    const text = "halo dari browser — ünïcödé ✓\nline two";
    const code = await webSend(page, () => page.type("#send-text", text), "send-text");
    const got = await cliReceive(relay, [code], dir("cli-text"));
    expect(got.exit, got.err).toBe(0);
    expect(got.out).toBe(text);
    await waitView(page, "send-done"); // shown after the core's DELETE with the report returned
    const after = await stats();
    expect(after.transfers.text - before.transfers.text).toBe(1);
    expect(after.transport.ws - before.transport.ws).toBe(1);
    // Relay bytes are what it actually carried (sealed, plus framing), not the report's plaintext size.
    const plain = BigInt(new TextEncoder().encode(text).length);
    expect(after.bytes.total - before.bytes.total).toBeGreaterThanOrEqual(Number(wireBytes(plain)));
    await expectNoCsp(page);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "CLI → web: one file streams to disk intact (SW tier)",
  async () => {
    const src = dir("cli-src");
    const body = bigRandom(2 * 1024 * 1024 + 13);
    writeFileSync(join(src, "photo-cli.bin"), body);
    const sender = await cliSend(relay, ["photo-cli.bin"], src);
    const page = await app();
    await webReceive(page, sender.code);
    await waitView(page, "receive-offer");
    expect(await slot(page, "offer")).toContain("photo-cli.bin");
    browser.downloads.length = 0;
    await act(page, "save");
    await waitView(page, "receive-done");
    expect((await browser.waitDownload(20_000)).state).toBe("completed");
    expect(hashFile(join(browser.downloadDir, "photo-cli.bin"))).toBe(sha256(body));
    expect((await sender.done).exit).toBe(0);
    await expectNoCsp(page);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "CLI → web: a folder arrives as a zip that unzip reads back",
  async () => {
    const src = dir("cli-src");
    const tree = {
      "trip/a.txt": new TextEncoder().encode("A"),
      "trip/deep/b.bin": random(300_000),
    };
    mkdirSync(join(src, "trip/deep"), { recursive: true });
    for (const [n, b] of Object.entries(tree)) writeFileSync(join(src, n), b);
    const sender = await cliSend(relay, ["trip"], src);
    const page = await app();
    await webReceive(page, sender.code);
    await waitView(page, "receive-offer");
    browser.downloads.length = 0;
    await act(page, "save");
    await waitView(page, "receive-done");
    expect((await browser.waitDownload(20_000)).state).toBe("completed");
    const out = dir("unzipped");
    const unzip = Bun.spawnSync(["unzip", "-q", join(browser.downloadDir, "trip.zip"), "-d", out]);
    expect(unzip.exitCode, unzip.stderr.toString()).toBe(0);
    for (const [n, b] of Object.entries(tree)) expect(hashFile(join(out, n))).toBe(sha256(b));
    expect((await sender.done).exit).toBe(0);
    await expectNoCsp(page);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "web → web: text shows at once, a file saves intact",
  async () => {
    // Two tabs of one Chrome: they share its HTTP cache, so this also proves core's relay fetches
    // bypass the cache lock (identical `mailbox?after=0` long-polls would otherwise queue).
    await webToWeb(await app(), await app(), browser);
  },
  T,
);

async function webToWeb(sender: Page, receiver: Page, rb: Browser) {
  const text = "<b>not html</b> & still text";
  const code = await webSend(sender, () => sender.type("#send-text", text), "send-text");
  await webReceive(receiver, code);
  await waitView(receiver, "receive-text");
  expect(await slot(receiver, "received-text")).toBe(text);
  expect(await receiver.eval(`document.querySelectorAll("b").length`)).toBe(0);
  await waitView(sender, "send-done");

  const src = dir("web-src");
  const body = bigRandom(1024 * 1024 + 1);
  writeFileSync(join(src, "web2web.bin"), body);
  await act(sender, "restart");
  const code2 = await webSend(sender, () =>
    setFiles(sender, "#pick-files", [join(src, "web2web.bin")]),
  );
  await act(receiver, "restart");
  await webReceive(receiver, code2);
  await waitView(receiver, "receive-offer");
  rb.downloads.length = 0;
  await act(receiver, "save");
  await waitView(receiver, "receive-done");
  await waitView(sender, "send-done");
  expect((await rb.waitDownload(20_000)).state).toBe("completed");
  expect(hashFile(join(rb.downloadDir, "web2web.bin"))).toBe(sha256(body));
  await expectNoCsp(sender, receiver);
}

test.skipIf(!chromeAvailable)(
  "share link: hash cleared first, code prefilled, zero /v1 requests",
  async () => {
    const page = await browser.newPage();
    await page.goto(`${relay.url}/app/#sapi-kuda-kerbau`);
    await waitView(page, "receive-idle");
    expect(await page.eval("location.hash")).toBe("");
    expect(await page.eval(`document.querySelector("#code-input").value`)).toBe("sapi-kuda-kerbau");
    await Bun.sleep(500);
    expect(page.requestsMatching(/\/v1\//)).toEqual([]);
    await expectNoCsp(page);
  },
  T,
);

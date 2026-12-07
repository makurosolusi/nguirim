// Desktop UI against real `nguirim bridge` processes: files, folders and text in both directions.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliReceive, cliSend, killClis, sha256 } from "../../../web/test/e2e/relay.server.ts";
import {
  act,
  chromeAvailable,
  type E2E,
  openDesktop,
  slot,
  startE2E,
  uiReceive,
  uiSendFiles,
  waitView,
} from "./desktop.harness.ts";

const T = 90_000;
let e: E2E;
beforeAll(async () => {
  if (chromeAvailable) e = await startE2E();
}, T);
afterAll(async () => {
  await e?.stop();
}, 30_000);
afterEach(killClis);

const random = (n: number) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 65_536)
    crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65_536)));
  return out;
};
/** Relative path → sha256 of every file under `root`. */
function hashTree(root: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(join(root, rel))) {
    const r = join(rel, name);
    if (statSync(join(root, r)).isDirectory()) Object.assign(out, hashTree(root, r));
    else out[r] = sha256(new Uint8Array(readFileSync(join(root, r))));
  }
  return out;
}

test.skipIf(!chromeAvailable)(
  "UI sends a file, the CLI receives it with equal sha256",
  async () => {
    const src = e.dir("src");
    const bytes = random(3 * 1024 * 1024 + 11);
    writeFileSync(join(src, "photo.bin"), bytes);
    const page = await openDesktop(e);
    const code = await uiSendFiles(e, page, [join(src, "photo.bin")]);
    expect(code).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
    const out = e.dir("cli-out");
    const got = await cliReceive(e.relay, [code], out);
    expect(got.exit, got.err).toBe(0);
    await waitView(page, "send-done");
    expect(sha256(new Uint8Array(readFileSync(join(out, "photo.bin"))))).toBe(sha256(bytes));
    expect(await slot(page, "send-done")).toContain("Sent 1 file");
    expect(page.consoleErrors).toEqual([]);
    expect(await page.cspViolations()).toEqual([]);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "CLI sends a folder, the UI accepts it, every file has an equal sha256",
  async () => {
    const src = e.dir("src");
    const tree = join(src, "album");
    mkdirSync(join(tree, "sub"), { recursive: true });
    writeFileSync(join(tree, "a.bin"), random(2 * 1024 * 1024 + 3));
    writeFileSync(join(tree, "sub", "b.txt"), "hello folder");
    writeFileSync(join(tree, "sub", "c.bin"), random(70_000));
    const dest = e.dir("ui-dest");
    const page = await openDesktop(e, { downloadDir: dest });
    const sender = await cliSend(e.relay, [tree], src);
    await uiReceive(page, sender.code);
    await waitView(page, "receive-offer");
    expect(await slot(page, "offer")).toBe("album");
    await act(page, "accept");
    await waitView(page, "receive-done");
    expect((await sender.done).exit).toBe(0);
    expect(hashTree(join(dest, "album"))).toEqual(hashTree(tree));
    expect(await slot(page, "receive-done")).toContain("Saved album");
    expect(page.consoleErrors).toEqual([]);
    expect(await page.cspViolations()).toEqual([]);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "text goes both ways: UI → CLI and CLI → UI",
  async () => {
    const page = await openDesktop(e);
    const msg = "grüße from the desktop — 日本語 ✓";
    await page.type("#send-text", msg);
    await act(page, "send-text");
    await waitView(page, "send-waiting");
    const got = await cliReceive(e.relay, [await slot(page, "code")], e.dir("cli-out"));
    expect(got.exit, got.err).toBe(0);
    expect(got.out + got.err).toContain(msg);
    await waitView(page, "send-done");

    const back = "reply from the CLI";
    const sender = await cliSend(e.relay, ["-t", back], e.dir("cwd"));
    await uiReceive(page, sender.code);
    await waitView(page, "receive-text"); // short text is accepted without asking
    expect(await slot(page, "received-text")).toBe(back);
    expect((await sender.done).exit).toBe(0);
  },
  T,
);

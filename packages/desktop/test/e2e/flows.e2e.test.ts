// Desktop UI against real bridges: decline, cancel, a mistyped code, and the transport badge.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cliReceive, cliSend, killClis, spawnCli } from "../../../web/test/e2e/relay.server.ts";
import {
  act,
  chromeAvailable,
  type E2E,
  openDesktop,
  RECENT_KEY,
  slot,
  startE2E,
  stored,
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

const file = (dir: string, name: string, size: number) => {
  const p = join(dir, name);
  writeFileSync(p, new Uint8Array(size).fill(7));
  return p;
};
/** Run `fn` with NGUIRIM_TRANSPORT set for the bridges and CLIs spawned inside it. */
async function withTransport<T>(via: string, fn: () => Promise<T>): Promise<T> {
  const old = process.env.NGUIRIM_TRANSPORT;
  process.env.NGUIRIM_TRANSPORT = via;
  try {
    return await fn();
  } finally {
    if (old === undefined) delete process.env.NGUIRIM_TRANSPORT;
    else process.env.NGUIRIM_TRANSPORT = old;
  }
}

test.skipIf(!chromeAvailable)(
  "declining an offer returns to idle, saves nothing and the sender is told",
  async () => {
    const src = e.dir("src");
    const dest = e.dir("ui-dest");
    const page = await openDesktop(e, { downloadDir: dest });
    const sender = await cliSend(e.relay, [file(src, "no.bin", 50_000)], src);
    await uiReceive(page, sender.code);
    await waitView(page, "receive-offer");
    await act(page, "decline");
    await waitView(page, "receive-idle");
    expect((await sender.done).exit).not.toBe(0);
    expect(readdirSync(dest)).toEqual([]);
    expect(await stored(page, RECENT_KEY)).toBeNull();
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "Esc cancels while the code is shown; Cancel stops a send that has begun",
  async () => {
    const src = e.dir("src");
    const page = await openDesktop(e);
    await uiSendFiles(e, page, [file(src, "esc.bin", 10_000)]);
    await page.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await waitView(page, "send-idle");

    const code = await uiSendFiles(e, page, [file(src, "big.bin", 64 * 1024 * 1024)]);
    const out = e.dir("cli-out");
    const receiver = spawnCli(e.relay, [code], out);
    // The CLI receiver accepts at once, so "connected" is only a blink before "sending": wait for either.
    await page.waitFor(
      `["send-connected", "send-sending"].some((v) => document.querySelector('[data-view="' + v + '"]')?.hidden === false)`,
      30_000,
    );
    receiver.kill("SIGSTOP"); // the receiver stops reading: the transfer cannot finish
    await act(page, "cancel");
    await waitView(page, "send-idle");
    expect(await stored(page, RECENT_KEY)).toBeNull();
    receiver.kill("SIGCONT");
    receiver.kill();
    expect(existsSync(join(out, "big.bin"))).toBe(false);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "cancelling an accepted receive stops it and leaves no file",
  async () => {
    const src = e.dir("src");
    const dest = e.dir("ui-dest");
    const page = await openDesktop(e, { downloadDir: dest });
    const sender = await cliSend(e.relay, [file(src, "big.bin", 64 * 1024 * 1024)], src);
    await uiReceive(page, sender.code);
    await waitView(page, "receive-offer");
    sender.proc.kill("SIGSTOP"); // the sender stops writing: nothing completes
    await act(page, "accept");
    await waitView(page, "receive-receiving");
    await act(page, "cancel");
    await waitView(page, "receive-idle");
    sender.proc.kill("SIGCONT");
    sender.proc.kill();
    expect(readdirSync(dest)).toEqual([]);
    expect(await stored(page, RECENT_KEY)).toBeNull();
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "a mistyped code shows the did-you-mean hint and still receives",
  async () => {
    const src = e.dir("src");
    const page = await openDesktop(e, { downloadDir: e.dir("ui-dest") });
    const sender = await cliSend(e.relay, [file(src, "typo.bin", 1000)], src);
    const [a, b, c] = sender.code.split("-") as [string, string, string];
    const typo = `${a.slice(0, -1)}${a.endsWith("a") ? "i" : "a"}-${b}-${c}`;
    await page.eval(`document.querySelector('[data-mode="receive"]').click()`);
    await page.type("#code-input", typo);
    await page.waitFor(
      `document.querySelector("#code-hint").textContent.startsWith("Did you mean")`,
    );
    expect(await page.eval(`document.querySelector("#code-hint").textContent`)).toBe(
      `Did you mean ${sender.code}? It will be corrected.`,
    );
    await act(page, "receive");
    await waitView(page, "receive-offer");
    await act(page, "decline");
    await sender.done;
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "a code that does not exist ends on the error screen",
  async () => {
    const page = await openDesktop(e);
    await uiReceive(page, "katak-biawak-kukang");
    await waitView(page, "receive-error");
    expect((await slot(page, "receive-error")).length).toBeGreaterThan(0);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "the badge shows the real transport: Local network on lan, WebSocket relay on ws",
  async () => {
    const src = e.dir("src");
    for (const [via, label] of [
      ["lan", "Local network"],
      ["ws", "Relay · WebSocket"],
    ] as const) {
      await withTransport(via, async () => {
        const page = await openDesktop(e);
        const code = await uiSendFiles(e, page, [file(src, `${via}.bin`, 2 * 1024 * 1024)]);
        const got = await cliReceive(e.relay, [code], e.dir("cli-out"));
        expect(got.exit, got.err).toBe(0);
        await waitView(page, "send-done");
        expect(await slot(page, "transport")).toBe(label);
        const recent = await stored<{ via: string }[]>(page, RECENT_KEY);
        expect(recent?.[0]?.via).toBe(via);
      });
    }
  },
  T,
);

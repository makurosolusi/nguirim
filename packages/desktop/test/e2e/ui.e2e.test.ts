// Desktop UI chrome against the real bridge: shortcuts, the Recent list and persisted settings.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "../../../web/test/e2e/browser.harness.ts";
import { cliReceive, cliSend, killClis } from "../../../web/test/e2e/relay.server.ts";
import {
  act,
  chromeAvailable,
  type E2E,
  openDesktop,
  RECENT_KEY,
  SETTINGS_KEY,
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

/** Press `key` with the platform shortcut modifier (⌘ on macOS, Ctrl elsewhere) through CDP. */
async function press(page: Page, key: string, shift = false): Promise<void> {
  const mac = await page.eval<boolean>(`/Mac/.test(navigator.userAgent)`);
  const modifiers = (mac ? 4 : 2) | (shift ? 8 : 0);
  const code = /\d/.test(key) ? `Digit${key}` : key === "," ? "Comma" : `Key${key.toUpperCase()}`;
  for (const type of ["rawKeyDown", "keyUp"])
    await page.send("Input.dispatchKeyEvent", {
      type,
      key,
      code,
      modifiers,
      windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
    });
}
const visible = (page: Page, selector: string) =>
  page.eval<boolean>(`document.querySelector(${JSON.stringify(selector)})?.hidden === false`);
const active = (page: Page) =>
  page.eval<string>(`document.querySelector('[data-mode][aria-pressed="true"]').dataset.mode`);

test.skipIf(!chromeAvailable)(
  "shortcuts: mod+2 / mod+1 switch tabs, mod+, toggles Settings, mod+O opens the file dialog",
  async () => {
    const page = await openDesktop(e);
    expect(await active(page)).toBe("send");
    await press(page, "2");
    expect(await active(page)).toBe("receive");
    await waitView(page, "receive-idle");
    await press(page, "1");
    expect(await active(page)).toBe("send");
    await press(page, ",");
    expect(await visible(page, '[data-show="panel-settings"]')).toBe(true);
    await press(page, ",");
    expect(await visible(page, '[data-show="panel-settings"]')).toBe(false);

    const src = e.dir("src");
    const path = join(src, "o.txt");
    writeFileSync(path, "x");
    e.desktop.picks.files = [path];
    await press(page, "o");
    await page.waitFor(
      `document.querySelector('[data-text="picked"]')?.textContent.includes("1 file")`,
    );
    expect(e.desktop.calls.some((c) => c.cmd === "pick_files")).toBe(true);
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "Recent gets an entry per transfer and never stores the code",
  async () => {
    const src = e.dir("src");
    const dest = e.dir("ui-dest");
    const page = await openDesktop(e, { downloadDir: dest });
    const sent = join(src, "sent.bin");
    writeFileSync(sent, new Uint8Array(30_000).fill(1));
    const sendCode = await uiSendFiles(e, page, [sent]);
    expect((await cliReceive(e.relay, [sendCode], e.dir("cli-out"))).exit).toBe(0);
    await waitView(page, "send-done");

    const back = join(src, "back.bin");
    writeFileSync(back, new Uint8Array(20_000).fill(2));
    const sender = await cliSend(e.relay, [back], src);
    await uiReceive(page, sender.code);
    await waitView(page, "receive-offer");
    await act(page, "accept");
    await waitView(page, "receive-done");

    const raw = await page.eval<string>(`localStorage.getItem(${JSON.stringify(RECENT_KEY)})`);
    const recent = JSON.parse(raw) as { dir: string; name: string }[];
    expect(recent.map((r) => `${r.dir}:${r.name}`)).toEqual(["received:back.bin", "sent:sent.bin"]);
    for (const code of [sendCode, sender.code]) {
      expect(raw).not.toContain(code);
      for (const word of code.split("-")) expect(raw).not.toContain(word);
    }
    await page.eval(`document.querySelector('[data-ui="recent"]').click()`);
    const shown = await page.eval<string>(
      `document.querySelector('[data-recent-list]').textContent`,
    );
    expect(shown).toContain("back.bin");
    expect(shown).toContain("sent.bin");
  },
  T,
);

test.skipIf(!chromeAvailable)(
  "settings persist across a page reload and drive the next transfer",
  async () => {
    const dest = e.dir("picked-dest");
    const page = await openDesktop(e);
    e.desktop.picks.dest = dest;
    await press(page, ",");
    await page.eval(`document.querySelector('[data-ui="download-change"]').click()`);
    await page.waitFor(
      `document.querySelector('[data-text="download-dir"]').textContent === ${JSON.stringify(dest)}`,
    );
    await page.eval(`document.querySelector('[data-setting="offline"]').click()`);
    await page.eval(`document.querySelector('[data-setting="launchAtLogin"]').click()`);
    const before = await stored<Record<string, unknown>>(page, SETTINGS_KEY);
    expect(before).toMatchObject({
      downloadDir: dest,
      offline: true,
      launchAtLogin: true,
      relayUrl: e.relay.url,
    });
    expect(e.desktop.calls.some((c) => c.cmd === "set_launch_at_login" && c.args.on === true)).toBe(
      true,
    );

    await page.goto(`${e.desktop.url}/`);
    await page.waitFor(`document.querySelector('[data-view="send-idle"]')?.hidden === false`);
    expect(await stored(page, SETTINGS_KEY)).toEqual(before);
    await press(page, ",");
    await page.waitFor(`document.querySelector('[data-setting="offline"]')?.checked === true`);
    expect(
      await page.eval(`document.querySelector('[data-setting="launchAtLogin"]').checked`),
    ).toBe(true);
    expect(
      await page.eval(`document.querySelector('[data-text="download-dir"]').textContent`),
    ).toBe(dest);
    expect(await page.eval(`document.querySelector("#relay-url").value`)).toBe(e.relay.url);
  },
  T,
);

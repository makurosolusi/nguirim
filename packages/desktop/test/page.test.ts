import { expect, test } from "bun:test";
import { VIEW_STATES } from "@nguirim/web/app/view.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { DesktopPage } from "../src/DesktopPage.tsx";
import { SHORTCUTS } from "../src/shortcut.keys.ts";

const html = renderToStaticMarkup(DesktopPage());

test("every screen once, only send-idle visible, panels hidden until opened", () => {
  for (const s of VIEW_STATES)
    expect(html.match(new RegExp(`data-view="${s}"`, "g")), s).toHaveLength(1);
  const visible = [...html.matchAll(/<section data-view="([^"]+)"([^>]*)>/g)].filter(
    (m) => !m[2]?.includes("hidden"),
  );
  expect(visible.map((m) => m[1])).toEqual(["send-idle"]);
  for (const p of ["settings", "recent", "onboarding"])
    expect(html).toMatch(new RegExp(`<section data-show="panel-${p}" hidden=""`));
});

test("desktop variant controls are there, web-only ones are not", () => {
  for (const action of [
    "pick-files",
    "pick-folder",
    "send-files",
    "copy-code",
    "copy-link",
    "accept",
    "decline",
    "change-dest",
    "reveal",
    "open-folder",
  ])
    expect(html, action).toContain(`data-action="${action}"`);
  expect(html).toContain('data-show="share-link" hidden=""');
  expect(html).toContain('data-kind="dir"');
  expect(html).toContain("Keep nguirim open");
  expect(html).toContain("press Accept");
  expect(html).not.toContain('data-action="share"');
  expect(html).not.toContain('data-action="save"');
  expect(html).not.toContain('type="file"');
  expect(html).not.toContain("Keep this tab open");
});

test("settings, welcome, recent, shortcuts and drop overlay are prerendered and labelled", () => {
  for (const s of ["offline", "launchAtLogin", "finderAction"]) {
    expect(html).toContain(`id="set-${s}"`);
    expect(html).toContain(`for="set-${s}"`);
    expect(html).toContain(`aria-describedby="set-${s}-desc"`);
  }
  expect(html).toContain("Beta");
  expect(html).not.toMatch(/id="set-offline"[^>]*checked/);
  for (const ui of [
    "probe",
    "onboarding-done",
    "recent-clear",
    "download-change",
    "relay-save",
    "help",
    "close-help",
  ])
    expect(html, ui).toContain(`data-ui="${ui}"`);
  for (const label of ["Recent transfers", "Keyboard shortcuts", "Settings", "Back"])
    expect(html).toContain(`aria-label="${label}"`);
  expect(html).toContain("<dialog");
  expect(html.match(/<dt/g)?.length).toBeGreaterThanOrEqual(SHORTCUTS.length);
  expect(html).toContain("data-drop-overlay");
  expect(html).toContain("No transfers yet");
  expect(html).toContain('role="status" aria-live="polite"');
  expect(html).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=/);
});

test("the Finder action row tells the user where to tick it if macOS hides it", () => {
  expect(html).toContain("Keyboard Shortcuts");
  expect(html).toContain("Open With");
});

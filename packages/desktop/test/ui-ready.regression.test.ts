import { expect, test } from "bun:test";
import { join } from "node:path";

// Regression (QA 2026-12-07): the main window is created `visible(false)` and only `ui_ready` shows it
// (src-tauri/src/window.rs). WebKit never runs requestAnimationFrame callbacks for a window that was
// never ordered front, so gating `ui_ready` on rAF means the window never appears on macOS.
// Reproduced: launch the release .app, no window, no `window_ready_ms`; a plain WKWebView in an
// un-shown NSWindow fires setTimeout but not rAF until the window is shown.
test("main.ts reports ui_ready without waiting for requestAnimationFrame", async () => {
  const src = await Bun.file(join(import.meta.dir, "../src/main.ts")).text();
  const call = src.indexOf('invoke("ui_ready")');
  expect(call).toBeGreaterThan(-1);
  expect(src.slice(0, call)).not.toMatch(/requestAnimationFrame\s*\(/);
});

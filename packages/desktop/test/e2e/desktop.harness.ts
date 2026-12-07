// E2E harness: serves the built desktop UI and fakes the Tauri side over a WebSocket that drives real `nguirim bridge` processes.
// biome-ignore-all lint/suspicious/noExplicitAny: IPC payloads are untyped JSON.
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Browser, chromeAvailable, type Page } from "../../../web/test/e2e/browser.harness.ts";
import { buildWeb } from "../../../web/test/e2e/dist.server.ts";
import { killClis, type Relay, startRelay } from "../../../web/test/e2e/relay.server.ts";

export { chromeAvailable };

const desktopRoot = resolve(import.meta.dir, "../..");
const dist = join(desktopRoot, "dist");
const CLI_MAIN = resolve(desktopRoot, "../cli/src/main.ts");
/** Settings key the UI persists (PLAN §7). */
export const SETTINGS_KEY = "nguirim.settings";
export const RECENT_KEY = "nguirim.recent";

/** What the native dialogs return; tests change these before clicking. */
export interface Picks {
  files: string[];
  folder: string | null;
  dest: string | null;
}

/** One logged IPC call from the page. */
export interface IpcCall {
  cmd: string;
  args: any;
}

interface Child {
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
}

/** The fake Rust side: static UI, IPC over WebSocket, real bridge children. */
export interface Desktop {
  url: string;
  picks: Picks;
  calls: IpcCall[];
  stop(): Promise<void>;
}

/** Page-side `window.__TAURI__` that forwards every invoke to the harness and receives events back. */
const TAURI_SHIM = (downloadDir: string) => `(() => {
  const ws = new WebSocket("ws://" + location.host + "/ipc");
  const open = new Promise((r) => ws.addEventListener("open", r));
  const pending = new Map();
  const listeners = new Map();
  let n = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.event) { for (const fn of listeners.get(m.event) ?? []) fn({ payload: m.payload }); return; }
    const p = pending.get(m.req); pending.delete(m.req);
    if (m.error !== undefined) p.reject(m.error); else p.resolve(m.result);
  };
  window.__TAURI__ = {
    core: { invoke: async (cmd, args) => {
      await open;
      const req = ++n;
      ws.send(JSON.stringify({ req, cmd, args }));
      return new Promise((resolve, reject) => pending.set(req, { resolve, reject }));
    } },
    event: { listen: async (event, fn) => { listeners.set(event, [...(listeners.get(event) ?? []), fn]); return () => {}; } },
    path: { downloadDir: async () => ${JSON.stringify(downloadDir)} },
  };
})();`;

let built: Promise<void> | undefined;
/** Build the desktop dist once per test process. */
function buildDesktop(): Promise<void> {
  built ??= (async () => {
    const p = Bun.spawn(["bun", "build.ts"], {
      cwd: desktopRoot,
      stdout: "ignore",
      stderr: "pipe",
    });
    if ((await p.exited) !== 0)
      throw new Error(`desktop build failed: ${await new Response(p.stderr).text()}`);
  })();
  return built;
}

/** Start the UI server; bridge children are spawned per `transfer_start` and die with their page. */
export function startDesktop(): Desktop {
  const picks: Picks = { files: [], folder: null, dest: null };
  const calls: IpcCall[] = [];
  const server = Bun.serve<{ children: Map<string, Child> }>({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      const path = new URL(req.url).pathname;
      if (path === "/ipc")
        return srv.upgrade(req, { data: { children: new Map() } })
          ? undefined
          : new Response("upgrade failed", { status: 400 });
      if (path === "/blank")
        return new Response('<!doctype html><link rel="icon" href="data:,"><title>blank</title>', {
          headers: { "content-type": "text/html" },
        });
      let file = join(dist, path);
      if (!file.startsWith(dist)) return new Response("Not found", { status: 404 });
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      return existsSync(file)
        ? new Response(Bun.file(file))
        : new Response("Not found", { status: 404 });
    },
    websocket: {
      async message(ws, raw) {
        const { req, cmd, args } = JSON.parse(String(raw));
        calls.push({ cmd, args });
        const reply = (r: object) => ws.send(JSON.stringify({ req, ...r }));
        try {
          reply({ result: (await handle(ws, cmd, args)) ?? null });
        } catch (e) {
          reply({ error: String(e) });
        }
      },
      close(ws) {
        for (const { proc } of ws.data.children.values()) proc.kill();
      },
    },
  });

  type Sock = Bun.ServerWebSocket<{ children: Map<string, Child> }>;
  const emit = (ws: Sock, event: string, payload: unknown) =>
    ws.send(JSON.stringify({ event, payload }));

  async function handle(ws: Sock, cmd: string, args: any): Promise<unknown> {
    if (cmd === "pick_files") return picks.files;
    if (cmd === "pick_folder") return picks.folder;
    if (cmd === "pick_dest") return picks.dest;
    if (cmd === "transfer_write") {
      const c = ws.data.children.get(args.id);
      if (!c) throw new Error(`no bridge ${args.id}`);
      c.proc.stdin.write(`${args.line}\n`);
      await c.proc.stdin.flush();
      return null;
    }
    if (cmd !== "transfer_start") return null; // ui_ready, hide_window, reveal, open_folder, toggles: logged only
    const argv = [args.server ? ["-s", args.server] : [], "bridge"].flat();
    const proc = Bun.spawn(["bun", CLI_MAIN, ...argv], {
      env: process.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    ws.data.children.set(args.id, { proc });
    proc.stdin.write(`${args.commandLine}\n`);
    await proc.stdin.flush();
    void (async () => {
      let buf = "";
      for await (const chunk of proc.stdout) {
        buf += new TextDecoder().decode(chunk);
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          emit(ws, "bridge", { id: args.id, line: buf.slice(0, i) });
          buf = buf.slice(i + 1);
        }
      }
      emit(ws, "bridge-exit", { id: args.id, code: await proc.exited });
    })().catch(() => undefined); // the page (socket) may already be gone
    void new Response(proc.stderr).text().catch(() => undefined); // drain
    return null;
  }

  return {
    url: `http://127.0.0.1:${server.port}`,
    picks,
    calls,
    async stop() {
      await server.stop(true);
    },
  };
}

/** Everything one e2e file needs, started once in beforeAll. */
export interface E2E {
  relay: Relay;
  browser: Browser;
  desktop: Desktop;
  /** Scratch directory; `dir(name)` makes a fresh subfolder. */
  work: string;
  dir(name: string): string;
  stop(): Promise<void>;
}

export async function startE2E(): Promise<E2E> {
  await Promise.all([buildDesktop(), buildWeb()]); // the relay serves the web dist
  const work = mkdtempSync(join(tmpdir(), "nguirim-desktop-e2e-"));
  const relay = await startRelay();
  const desktop = startDesktop();
  const browser = await Browser.launch([
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
  ]);
  return {
    relay,
    browser,
    desktop,
    work,
    dir(name) {
      const d = join(work, `${name}-${crypto.randomUUID().slice(0, 6)}`);
      mkdirSync(d, { recursive: true });
      return d;
    },
    async stop() {
      await killClis();
      await browser.close();
      await desktop.stop();
      await relay.stop();
      rmSync(work, { recursive: true, force: true });
    },
  };
}

/** Open the desktop UI with the given settings (onboarded by default, relay = the local one). */
export async function openDesktop(e: E2E, settings: Record<string, unknown> = {}): Promise<Page> {
  const page = await e.browser.newPage();
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: TAURI_SHIM(join(e.work, "Downloads")),
  });
  await page.goto(`${e.desktop.url}/blank`);
  const all = { onboarded: true, relayUrl: e.relay.url, ...settings };
  await page.eval(
    `localStorage.clear(); localStorage.setItem(${JSON.stringify(SETTINGS_KEY)}, ${JSON.stringify(JSON.stringify(all))})`,
  );
  await page.goto(`${e.desktop.url}/`);
  await ready(page);
  return page;
}

/** Wait until the app booted (listeners registered, "Saves to" filled). */
export const ready = (page: Page) =>
  page.waitFor(
    `document.querySelector('[data-view="send-idle"]')?.hidden === false && document.querySelector('[data-text="dest"]')?.textContent`,
  );

/** Wait until screen `state` is the visible one. */
export const waitView = (page: Page, state: string, timeoutMs = 30_000) =>
  page.waitFor(`document.querySelector('[data-view="${state}"]')?.hidden === false`, timeoutMs);

/** Text of the first `[data-text=key]` slot. */
export const slot = (page: Page, key: string) =>
  page.eval<string>(`document.querySelector('[data-text="${key}"]')?.textContent ?? ""`);

/** Click `[data-action=name]` inside the visible screen. */
export const act = (page: Page, action: string) =>
  page.eval(
    `document.querySelector('[data-view]:not([hidden]) [data-action="${action}"]').click()`,
  );

/** Click a header tab ("send" | "receive"). */
export const tab = (page: Page, mode: "send" | "receive") =>
  page.eval(`document.querySelector('[data-mode="${mode}"]').click()`);

/** Parsed localStorage value. */
export const stored = <T = unknown>(page: Page, key: string) =>
  page.eval<T>(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}) ?? "null")`);

/** UI sends `paths`; resolves with the code once the code screen shows. */
export async function uiSendFiles(e: E2E, page: Page, paths: string[]): Promise<string> {
  e.desktop.picks.files = paths;
  await tab(page, "send");
  await act(page, "pick-files");
  await page.waitFor(
    `document.querySelector('[data-text="picked"]')?.textContent.includes("file")`,
  );
  await act(page, "send-files");
  await waitView(page, "send-waiting");
  return slot(page, "code");
}

/** UI types `code` on the Receive tab and presses Receive. */
export async function uiReceive(page: Page, code: string): Promise<void> {
  await tab(page, "receive");
  await page.type("#code-input", code);
  await act(page, "receive");
}

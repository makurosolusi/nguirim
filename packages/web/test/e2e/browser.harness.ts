// Tiny Chrome DevTools Protocol harness: Bun-only, no dependency, isolated temp profile.
// biome-ignore-all lint/suspicious/noExplicitAny: CDP payloads are untyped JSON.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CHROME_PATH =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const chromeAvailable = existsSync(CHROME_PATH);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Json = Record<string, any>;

export interface DownloadEvent {
  guid: string;
  state: "inProgress" | "completed" | "canceled";
  receivedBytes: number;
  totalBytes: number;
}

/** One attached page target (flat session). */
export class Page {
  consoleErrors: string[] = [];
  requests: string[] = [];
  constructor(
    private b: Browser,
    readonly sessionId: string,
  ) {}

  send(method: string, params: Json = {}): Promise<any> {
    return this.b.send(method, params, this.sessionId);
  }

  /** Navigate and wait for the load event. */
  async goto(url: string): Promise<void> {
    const loaded = this.b.once("Page.loadEventFired", this.sessionId);
    const nav = await this.send("Page.navigate", { url });
    // A failed navigation never fires a load event: fail now instead of hanging until the test timeout.
    if (nav.errorText) throw new Error(`navigation to ${url} failed: ${nav.errorText}`);
    await loaded;
  }

  /** Evaluate an expression (awaits promises); throws on exception. */
  async eval<T = any>(expression: string): Promise<T> {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(
        `eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
      );
    }
    return r.result.value as T;
  }

  text(selector = "body"): Promise<string> {
    return this.eval(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? null`);
  }

  /** Real mouse click at the element centre (counts as a user gesture). */
  async click(selector: string): Promise<void> {
    const { x, y } = await this.eval(
      `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    for (const type of ["mousePressed", "mouseReleased"]) {
      await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }

  /** Focus the element and insert text as if typed. */
  async type(selector: string, text: string): Promise<void> {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.send("Input.insertText", { text });
  }

  /** Poll `expression` until truthy. */
  async waitFor(expression: string, timeoutMs = 10_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await this.eval(`Boolean(${expression})`).catch(() => false)) return;
      await sleep(50);
    }
    throw new Error(`waitFor timed out: ${expression}`);
  }

  /** Securitypolicyviolation events recorded by the injected listener. */
  cspViolations(): Promise<string[]> {
    return this.eval("window.__csp ?? []");
  }

  /** Request URLs matching `re` (for "zero /v1 requests" proofs). */
  requestsMatching(re: RegExp): string[] {
    return this.requests.filter((u) => re.test(u));
  }
}

export class Browser {
  downloads: DownloadEvent[] = [];
  readonly downloadDir: string;
  readonly pid: number;
  private ws!: WebSocket;
  private seq = 0;
  private pending = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  private listeners: { method: string; session?: string; fn: (p: Json) => void }[] = [];
  private pages = new Map<string, Page>();
  private constructor(
    private proc: Bun.Subprocess,
    private profile: string,
    downloadDir: string,
  ) {
    this.downloadDir = downloadDir;
    this.pid = proc.pid;
  }

  static async launch(extraArgs: string[] = []): Promise<Browser> {
    const profile = mkdtempSync(join(tmpdir(), "nguirim-chrome-"));
    const downloadDir = mkdtempSync(join(tmpdir(), "nguirim-dl-"));
    const proc = Bun.spawn(
      [
        CHROME_PATH,
        "--headless=new",
        `--user-data-dir=${profile}`,
        "--remote-debugging-port=0",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-sync",
        "--password-store=basic",
        "--use-mock-keychain",
        ...extraArgs,
        "about:blank",
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    const b = new Browser(proc, profile, downloadDir);
    try {
      await b.connect();
      b.on("Browser.downloadProgress", (p) => b.downloads.push(p as DownloadEvent));
      await b.send("Browser.setDownloadBehavior", {
        behavior: "allow",
        downloadPath: downloadDir,
        eventsEnabled: true,
      });
      return b;
    } catch (e) {
      await b.close();
      throw e;
    }
  }

  private async connect(): Promise<void> {
    const file = join(this.profile, "DevToolsActivePort");
    // Chrome creates the file before it writes it: wait for both lines (port, then ws path).
    let lines: string[] = [];
    for (let i = 0; i < 200 && lines.length < 2; i++) {
      lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
      if (lines.length < 2) await sleep(50);
    }
    const [port, path] = lines;
    if (!port || !path) throw new Error("Chrome did not write DevToolsActivePort within 10 s");
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise<void>((ok, fail) => {
      this.ws.onopen = () => ok();
      this.ws.onerror = () => fail(new Error("CDP websocket failed to open"));
    });
    this.ws.onmessage = (ev) => this.onMessage(JSON.parse(String(ev.data)));
  }

  private onMessage(m: Json) {
    if (m.id !== undefined) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (m.error) p?.fail(new Error(`${m.error.message} (${m.error.code})`));
      else p?.ok(m.result);
      return;
    }
    for (const l of this.listeners)
      if (l.method === m.method && l.session === m.sessionId) l.fn(m.params);
  }

  send(method: string, params: Json = {}, sessionId?: string): Promise<any> {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((ok, fail) =>
      this.pending.set(id, { ok, fail: (e) => fail(new Error(`${method}: ${e.message}`)) }),
    );
  }

  /** Subscribe to a browser-level (no session) or session event. */
  on(method: string, fn: (p: Json) => void, session?: string) {
    this.listeners.push({ method, session, fn });
  }

  once(method: string, session?: string): Promise<Json> {
    return new Promise((ok) => {
      const l = {
        method,
        session,
        fn: (p: Json) => {
          this.listeners = this.listeners.filter((x) => x !== l);
          ok(p);
        },
      };
      this.listeners.push(l);
    });
  }

  /** Open a new tab with logging, request log, console/CSP error capture enabled. */
  async newPage(): Promise<Page> {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this, sessionId);
    this.pages.set(sessionId, page);
    this.on(
      "Runtime.exceptionThrown",
      (p) =>
        page.consoleErrors.push(
          `exception: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`,
        ),
      sessionId,
    );
    this.on(
      "Runtime.consoleAPICalled",
      (p) => {
        if (p.type === "error")
          page.consoleErrors.push(
            `console.error: ${p.args.map((a: Json) => a.value ?? a.description).join(" ")}`,
          );
      },
      sessionId,
    );
    this.on(
      "Log.entryAdded",
      (p) => {
        if (p.entry.level === "error") page.consoleErrors.push(`log: ${p.entry.text}`);
      },
      sessionId,
    );
    this.on("Network.requestWillBeSent", (p) => page.requests.push(p.request.url), sessionId);
    for (const d of ["Page", "Runtime", "Network", "Log"]) await page.send(`${d}.enable`);
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__csp = []; document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));`,
    });
    return page;
  }

  /** Wait until a download reaches a terminal state; returns its events' last entry. */
  async waitDownload(timeoutMs = 60_000): Promise<DownloadEvent> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const done = this.downloads.find((d) => d.state !== "inProgress");
      if (done) return done;
      await sleep(50);
    }
    throw new Error("download did not finish in time");
  }

  /** Close Chrome (SIGKILL fallback) and delete the temp profile and download dir. */
  async close(): Promise<void> {
    this.ws?.close();
    this.proc.kill();
    await Promise.race([this.proc.exited, sleep(3000)]);
    if (this.proc.exitCode === null) this.proc.kill(9);
    await this.proc.exited;
    for (const d of [this.profile, this.downloadDir])
      rmSync(d, { recursive: true, force: true, maxRetries: 5 });
  }
}

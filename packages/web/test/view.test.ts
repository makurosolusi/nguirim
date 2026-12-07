import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppPage } from "../src/app/AppPage.tsx";
import { qrPath } from "../src/app/qr.view.ts";
import { encode } from "../src/app/vendor/uqr.ts";
import {
  setProgress,
  setShown,
  setText,
  show,
  VIEW_STATES,
  type ViewNode,
  type ViewRoot,
} from "../src/app/view.ts";

interface FakeNode extends ViewNode {
  attrs: Record<string, string>;
  view?: string;
  focused: boolean;
}
const node = (attrs: Record<string, string>, view?: string): FakeNode => {
  const n: FakeNode = {
    attrs,
    view,
    focused: false,
    hidden: false,
    textContent: "",
    dataset: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.replace("data-", ""), v])),
    setAttribute(k, v) {
      n.attrs[k] = v;
    },
    removeAttribute(k) {
      delete n.attrs[k];
    },
    focus() {
      n.focused = true;
    },
  };
  return n;
};
/** A document with a few nodes; supports `[data-x]`, `[data-x="y"]` and `[data-view="v"] [data-focus]`. */
const rootOf = (nodes: FakeNode[]): ViewRoot => ({
  querySelectorAll(sel) {
    const m = /^(?:\[data-view="([^"]+)"\] )?\[(data-[a-z]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (!m) throw new Error(`unsupported selector ${sel}`);
    return nodes.filter(
      (n) =>
        (m[1] === undefined || n.view === m[1]) &&
        (m[2] ?? "") in n.attrs &&
        (m[3] === undefined || n.attrs[m[2] ?? ""] === m[3]),
    );
  },
});

test("show() reveals exactly one view, flips the mode tab and focuses its heading", () => {
  const idle = node({ "data-view": "send-idle" });
  const waiting = node({ "data-view": "send-waiting" });
  const heading = node({ "data-focus": "" }, "send-waiting");
  const sendTab = node({ "data-mode": "send" });
  const recvTab = node({ "data-mode": "receive" });
  const root = rootOf([idle, waiting, heading, sendTab, recvTab]);
  show("send-waiting", root);
  expect([idle.hidden, waiting.hidden]).toEqual([true, false]);
  expect(heading.focused).toBe(true);
  expect(sendTab.attrs["aria-pressed"]).toBe("true");
  show("receive-idle", root);
  expect([idle.hidden, waiting.hidden]).toEqual([true, true]);
  expect(recvTab.attrs["aria-pressed"]).toBe("true");
  expect(sendTab.attrs["aria-pressed"]).toBe("false");
});

test("setText sets textContent only; setShown and setProgress toggle hidden and value", () => {
  const a = node({ "data-text": "code" });
  const b = node({ "data-text": "code" });
  const share = node({ "data-show": "share", hidden: "" });
  const bar = node({ "data-progress": "" });
  const root = rootOf([a, b, share, bar]);
  setText("code", "<b>tiger-lamp</b>", root);
  expect([a.textContent, b.textContent]).toEqual(["<b>tiger-lamp</b>", "<b>tiger-lamp</b>"]);
  setShown("share", true, root);
  expect(share.hidden).toBe(false);
  setProgress(1.7, root);
  expect(bar.value).toBe(1);
  setProgress(null, root);
  expect("value" in bar.attrs).toBe(false);
});

test("view.ts and qr.view.ts never use innerHTML", async () => {
  for (const f of ["view.ts", "qr.view.ts"]) {
    const code = (await Bun.file(`${import.meta.dir}/../src/app/${f}`).text()).replace(
      /\/\/.*|\/\*[\s\S]*?\*\//g,
      "",
    );
    expect(code, f).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  }
});

test("AppPage prerenders every state, only send-idle visible", () => {
  const html = renderToStaticMarkup(AppPage());
  for (const s of VIEW_STATES)
    expect(html, s).toMatch(new RegExp(`<section data-view="${s}"[^>]*>`));
  const visible = [...html.matchAll(/<section data-view="([^"]+)"([^>]*)>/g)].filter(
    (m) => !m[2]?.includes("hidden"),
  );
  expect(visible.map((m) => m[1])).toEqual(["send-idle"]);
});

test("AppPage has the required controls, labels and live regions", () => {
  const html = renderToStaticMarkup(AppPage());
  for (const text of [
    "Keep this tab open",
    "Start again",
    "Receive",
    "Save",
    "Decline",
    "Copy",
    "Share",
    "Cancel",
  ]) {
    expect(html).toContain(text);
  }
  for (const id of ["pick-files", "pick-folder", "send-text", "code-input"]) {
    expect(html).toContain(`for="${id}"`);
    expect(html).toContain(`id="${id}"`);
  }
  expect(html).toContain("webkitdirectory");
  expect(html).toContain('role="status" aria-live="polite"');
  expect(html.match(/role="alert"/g)?.length).toBeGreaterThanOrEqual(3);
  expect(html).toContain("<progress");
  expect(html).not.toMatch(/<script|<style|\sstyle=|\son[a-z]+=/);
});

test("qrPath draws one run per row of dark modules", () => {
  expect(qrPath([[true, true, false, true], [false, false, false, false], [true]])).toBe(
    "M0 0h2v1h-2zM3 0h1v1h-1zM0 2h1v1h-1z",
  );
  const { size, data } = encode("https://example.test/app/#tiger-lamp-ocean", {
    ecc: "L",
    border: 2,
  });
  expect(data).toHaveLength(size);
  const path = qrPath(data);
  expect(path.startsWith("M")).toBe(true);
  expect(path.match(/M/g)?.length).toBeGreaterThan(50);
});

test("SendScreens/ReceiveScreens desktop variant swaps web-only controls, web stays the default", async () => {
  const { SendScreens } = await import("../src/app/SendScreens.tsx");
  const { ReceiveScreens } = await import("../src/app/ReceiveScreens.tsx");
  const web = renderToStaticMarkup(SendScreens()) + renderToStaticMarkup(ReceiveScreens());
  const desktop =
    renderToStaticMarkup(SendScreens({ desktop: true })) +
    renderToStaticMarkup(ReceiveScreens({ desktop: true }));
  expect(renderToStaticMarkup(AppPage())).toContain(web);
  for (const s of VIEW_STATES) expect(desktop, s).toContain(`data-view="${s}"`);
  for (const a of ["pick-files", "pick-folder", "accept", "change-dest", "reveal", "open-folder"]) {
    expect(desktop, a).toContain(`data-action="${a}"`);
    expect(web, a).not.toContain(`data-action="${a}"`);
  }
  expect(desktop).toContain('data-show="share-link" hidden=""');
  expect(desktop).toContain('data-kind="dir"');
  expect(desktop).not.toMatch(/type="file"|data-action="(share|save)"|Keep this tab open/);
  expect(web).toMatch(/type="file"/);
  expect(web).toContain('data-action="save"');
});

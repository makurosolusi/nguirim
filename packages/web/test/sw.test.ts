import { expect, test } from "bun:test";

type Listener = (e: Record<string, unknown>) => void;
const listeners = new Map<string, Listener>();
const calls: string[] = [];
Object.assign(globalThis, {
  self: {
    addEventListener: (type: string, fn: Listener) => void listeners.set(type, fn),
    skipWaiting: async () => void calls.push("skipWaiting"),
    clients: { claim: async () => void calls.push("claim") },
    location: new URL("https://relay.test/app/sw.js"),
  },
});
await import("../src/app/sw.ts");

/** Fire a fetch event; returns the Response the SW chose, or null when it let the request through. */
async function fetchEvent(url: string): Promise<Response | null> {
  const chosen: Response[] = [];
  listeners.get("fetch")?.({
    request: new Request(url),
    respondWith: (r: Response) => void chosen.push(r),
  });
  return chosen[0] ?? null;
}

test("install and activate take control at once", async () => {
  listeners.get("install")?.({});
  listeners.get("activate")?.({ waitUntil: (p: Promise<unknown>) => p });
  await Bun.sleep(1);
  expect(calls).toEqual(["skipWaiting", "claim"]);
});

test("only registered /app/dl/<id> is served; everything else falls through", async () => {
  expect(await fetchEvent("https://relay.test/app/dl/unknown")).toBeNull();
  expect(await fetchEvent("https://relay.test/app/")).toBeNull();
  expect(await fetchEvent("https://relay.test/v1/rooms")).toBeNull();

  const { port1, port2 } = new MessageChannel();
  const seen: unknown[] = [];
  port1.onmessage = (ev) => seen.push(ev.data);
  listeners.get("message")?.({
    data: { type: "start", id: "abc-1", name: "ü file.zip", size: 3 },
    ports: [port2],
  });
  await Bun.sleep(5);
  expect(seen).toEqual(["registered"]);

  expect(await fetchEvent("https://other.test/app/dl/abc-1")).toBeNull(); // wrong origin
  const res = await fetchEvent("https://relay.test/app/dl/abc-1");
  expect(res?.headers.get("content-disposition")).toBe(
    "attachment; filename*=UTF-8''%C3%BC%20file.zip",
  );
  expect(res?.headers.get("content-type")).toBe("application/octet-stream");
  expect(res?.headers.get("content-length")).toBe("3");
  expect(await fetchEvent("https://relay.test/app/dl/abc-1")).toBeNull(); // single use

  // pull-based: the page answers each pull
  port1.onmessage = (ev) => {
    if (ev.data !== "pull") return;
    const chunk = new Uint8Array([1, 2, 3]).buffer;
    port1.postMessage(seen.length > 1 ? { done: true } : { chunk }, seen.length > 1 ? [] : [chunk]);
    seen.push("answered");
  };
  expect(new Uint8Array(await (res as Response).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  port1.close();
});

test("an error message from the page fails the response body", async () => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (ev) => ev.data === "pull" && port1.postMessage({ error: true });
  listeners.get("message")?.({ data: { type: "start", id: "bad", name: "x" }, ports: [port2] });
  const res = await fetchEvent("https://relay.test/app/dl/bad");
  await expect((res as Response).arrayBuffer()).rejects.toThrow();
  port1.close();
});

test("a start message without a port or with bad fields registers nothing", async () => {
  listeners.get("message")?.({ data: { type: "start", id: "np", name: "x" }, ports: [] });
  expect(await fetchEvent("https://relay.test/app/dl/np")).toBeNull();
});

test("an abort sent before any pull or fetch still errors the body", async () => {
  const { port1, port2 } = new MessageChannel();
  listeners.get("message")?.({ data: { type: "start", id: "early", name: "x" }, ports: [port2] });
  port1.postMessage({ error: true }); // no pull outstanding, nothing fetched yet
  await Bun.sleep(5);
  const res = await fetchEvent("https://relay.test/app/dl/early");
  await expect((res as Response).arrayBuffer()).rejects.toThrow();
  port1.close();
});

test("filenames are RFC 5987 encoded, including '()*, and lone surrogates do not throw", async () => {
  const { port1, port2 } = new MessageChannel();
  listeners.get("message")?.({
    data: { type: "start", id: "name", name: "a'(b)*\ud800.txt" },
    ports: [port2],
  });
  const res = await fetchEvent("https://relay.test/app/dl/name");
  expect(res?.headers.get("content-disposition")).toBe(
    "attachment; filename*=UTF-8''a%27%28b%29%2A%EF%BF%BD.txt",
  );
  port1.close();
});

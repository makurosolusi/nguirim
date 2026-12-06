// Test-only page script (bundled by the e2e test): registers the real sw.js and drives openDownload.
import { browserEnv, openDownload } from "../../src/app/download.service.ts";

const w = window as unknown as Record<string, unknown>;

w.__ready = async () => {
  // Trusted Types: the only policy allowed by the CSP, and it only vouches for the SW URL.
  const policy = (
    window as unknown as {
      trustedTypes: { createPolicy(n: string, r: object): { createScriptURL(u: string): string } };
    }
  ).trustedTypes.createPolicy("nguirim-sw", {
    createScriptURL: (url: string) => {
      if (url !== "/app/sw.js") throw new Error("Only /app/sw.js may be registered.");
      return url;
    },
  });
  await navigator.serviceWorker.register(policy.createScriptURL("/app/sw.js"), { scope: "/app/" });
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((ok) =>
      navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }),
    );
  }
};

/** Stream `size` bytes through tier b in `chunk` pieces; abort halfway when `abort`. Returns the SHA-256 hex. */
w.__download = async (name: string, size: number, chunk: number, abort: boolean) => {
  const sink = await openDownload(name, size, { ...browserEnv(), showSaveFilePicker: undefined });
  if (sink.tier !== "sw") throw new Error(`expected tier sw, got ${sink.tier}`);
  const all = new Uint8Array(size);
  for (let i = 0; i < size; i += 65536)
    crypto.getRandomValues(all.subarray(i, Math.min(i + 65536, size)));
  const writer = sink.writable.getWriter();
  for (let i = 0; i < size; i += chunk) {
    if (abort && i >= size / 2) {
      await sink.abort(new Error("integrity"));
      return "";
    }
    await writer.write(all.slice(i, i + chunk));
  }
  await sink.commit();
  const digest = await crypto.subtle.digest("SHA-256", all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

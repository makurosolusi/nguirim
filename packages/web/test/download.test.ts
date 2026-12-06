import { expect, test } from "bun:test";
import {
  BLOB_CAP_BYTES,
  type DownloadEnv,
  DownloadError,
  detectTier,
  openDownload,
  SW_DOWNLOAD_PATH,
} from "../src/app/download.service.ts";
import { TOO_BIG_FOR_BROWSER } from "../src/app/messages.ts";

const bytes = (...n: number[]) => new Uint8Array(n);

/** Env with every tier off; tests turn on what they need. */
function env(over: Partial<DownloadEnv> = {}): DownloadEnv & { saved: Blob[]; frames: string[] } {
  const saved: Blob[] = [];
  const frames: string[] = [];
  return {
    controller: null,
    startIframeDownload: (url) => {
      frames.push(url);
      return () => {};
    },
    saveBlob: (blob) => void saved.push(blob),
    saved,
    frames,
    ...over,
  };
}

/** A fake picker whose file records writes, close and abort. */
function picker() {
  const log: string[] = [];
  const stream = new WritableStream<Uint8Array>({
    write: (c) => void log.push(`write ${c.length}`),
    close: () => void log.push("close"),
    abort: () => void log.push("abort"),
  });
  const showSaveFilePicker = async (o: { suggestedName: string }) => {
    log.push(`pick ${o.suggestedName}`);
    return { createWritable: async () => stream };
  };
  return { log, showSaveFilePicker };
}

/** A fake Service Worker end: registers the stream, then pulls like the real sw.ts does. */
function fakeSw() {
  const received: unknown[] = [];
  let port: MessagePort | undefined;
  const controller = {
    postMessage(message: unknown, transfer: Transferable[]) {
      received.push(message);
      port = transfer[0] as MessagePort;
      port.onmessage = (ev) => received.push(ev.data);
      port.postMessage("registered");
    },
  };
  return { controller, received, pull: () => port?.postMessage("pull"), port: () => port };
}

test("tier detection: picker, then SW controller, then blob", () => {
  const p = picker();
  expect(detectTier(env({ showSaveFilePicker: p.showSaveFilePicker }))).toBe("picker");
  expect(detectTier(env({ controller: fakeSw().controller }))).toBe("sw");
  expect(detectTier(env())).toBe("blob");
});

test("tier a: writes through the picker file; commit closes; abort aborts it (no file left)", async () => {
  const p = picker();
  const sink = await openDownload("a.bin", 3, env({ showSaveFilePicker: p.showSaveFilePicker }));
  expect(sink.tier).toBe("picker");
  const w = sink.writable.getWriter();
  await w.write(bytes(1, 2, 3));
  await w.close(); // closing the stream does not finish the file
  expect(p.log).toEqual(["pick a.bin", "write 3"]);
  await sink.commit();
  expect(p.log.at(-1)).toBe("close");

  const q = picker();
  const bad = await openDownload("b.bin", 3, env({ showSaveFilePicker: q.showSaveFilePicker }));
  await bad.abort(new Error("integrity"));
  expect(q.log.at(-1)).toBe("abort");
  expect(q.log).not.toContain("close");
  await bad.abort(); // idempotent
  expect(q.log.filter((l) => l === "abort")).toHaveLength(1);
});

test("a cancelled picker is CANCELLED; a picker that fails otherwise falls to the next tier", async () => {
  const cancel = env({
    showSaveFilePicker: async () => {
      throw new DOMException("closed", "AbortError");
    },
  });
  expect(await openDownload("x", 1, cancel).catch((e) => e)).toMatchObject({ code: "CANCELLED" });
  const blocked = env({
    showSaveFilePicker: async () => {
      throw new DOMException("no gesture", "SecurityError");
    },
  });
  expect((await openDownload("x", 1, blocked)).tier).toBe("blob");
});

test("tier b: registers with the SW, then loads the iframe; chunks flow on pull; commit sends done", async () => {
  const sw = fakeSw();
  const e = env({ controller: sw.controller });
  const sink = await openDownload("f.zip", 5, e);
  expect(sink.tier).toBe("sw");
  expect(sw.received[0]).toMatchObject({ type: "start", name: "f.zip", size: 5 });
  const id = (sw.received[0] as { id: string }).id;
  expect(e.frames).toEqual([`${SW_DOWNLOAD_PATH}${id}`]);

  const w = sink.writable.getWriter();
  const written = w.write(bytes(1, 2, 3));
  await Bun.sleep(10);
  expect(sw.received).toHaveLength(1); // nothing sent before the SW pulls
  sw.pull();
  await written;
  await Bun.sleep(10);
  expect(sw.received[1]).toMatchObject({ chunk: expect.any(ArrayBuffer) });
  const committed = sink.commit();
  sw.pull();
  await committed;
  await Bun.sleep(10);
  expect(sw.received.at(-1)).toEqual({ done: true });
});

test("tier b abort tells the SW to error the stream; SW cancel rejects writes", async () => {
  const sw = fakeSw();
  const sink = await openDownload("f", undefined, env({ controller: sw.controller }));
  await sink.abort(new Error("integrity"));
  await Bun.sleep(10);
  expect(sw.received.at(-1)).toEqual({ error: true });

  const sw2 = fakeSw();
  const s2 = await openDownload("g", undefined, env({ controller: sw2.controller }));
  const w2 = s2.writable.getWriter();
  w2.closed.catch(() => {}); // the stream errors on purpose
  const pending = w2.write(bytes(1)).catch((e) => e);
  await Bun.sleep(5);
  sw2.port()?.postMessage("cancel"); // the SW end reports the user cancelled the download
  expect(await pending).toMatchObject({ code: "CANCELLED" });
});

test("tier c: object URL only on commit; abort never offers a file", async () => {
  const e = env();
  const sink = await openDownload("t.txt", 4, e);
  const w = sink.writable.getWriter();
  await w.write(bytes(1, 2));
  await w.write(bytes(3, 4));
  expect(e.saved).toHaveLength(0);
  await sink.commit();
  expect(e.saved).toHaveLength(1);
  expect(e.saved[0]?.size).toBe(4);

  const e2 = env();
  const bad = await openDownload("t.txt", 4, e2);
  await bad.writable.getWriter().write(bytes(1));
  await bad.abort(new Error("integrity"));
  expect(e2.saved).toHaveLength(0);
  expect(await bad.commit().catch((x) => x)).toBeInstanceOf(DownloadError);
  expect(e2.saved).toHaveLength(0);
});

test("tier c refuses offers over BLOB_CAP_BYTES with the browser sentence", async () => {
  const err = await openDownload("big", BLOB_CAP_BYTES + 1, env()).catch((e) => e);
  expect(err).toBeInstanceOf(DownloadError);
  expect(err).toMatchObject({ code: "TOO_BIG", message: TOO_BIG_FOR_BROWSER });
  expect(TOO_BIG_FOR_BROWSER).toContain("use Chrome or the CLI");
  expect((await openDownload("ok", BLOB_CAP_BYTES, env())).tier).toBe("blob");
});

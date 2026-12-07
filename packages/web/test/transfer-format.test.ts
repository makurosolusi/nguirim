import { expect, test } from "bun:test";
import { codeHint, HINT_EMPTY } from "../src/app/code.hint.ts";
import { describeFiles, fileKind, summarizeFiles } from "../src/app/files.summary.ts";
import { TRANSPORT, transportInfo } from "../src/app/progress.view.ts";
import { createMeter, formatDuration, formatSpeed } from "../src/app/transfer.meter.ts";

test("formatDuration rounds to seconds and switches units", () => {
  expect(formatDuration(0)).toBe("<1s");
  expect(formatDuration(400)).toBe("<1s");
  expect(formatDuration(12_400)).toBe("12s");
  expect(formatDuration(185_000)).toBe("3m 05s");
  expect(formatDuration(3_720_000)).toBe("1h 02m");
});

test("formatSpeed uses the byte units per second", () => {
  expect(formatSpeed(512)).toBe("512 B/s");
  expect(formatSpeed(4.2 * 1024 * 1024)).toBe("4.2 MB/s");
});

test("meter: average speed and ETA once enough time has passed", () => {
  let t = 1000;
  const m = createMeter(() => t);
  const first = m.update(0, 10_000);
  expect(first).toEqual({ fraction: 0, speed: 0, etaMs: null });
  t += 100; // too short to trust
  expect(m.update(500, 10_000).etaMs).toBeNull();
  t += 900; // 1 s in, 2 500 B done
  const r = m.update(2_500, 10_000);
  expect(r.fraction).toBe(0.25);
  expect(r.speed).toBe(2_500);
  expect(r.etaMs).toBe(3_000);
  t += 3_000;
  expect(m.update(10_000, 10_000)).toEqual({ fraction: 1, speed: 2_500, etaMs: 0 });
  expect(m.summary()).toEqual({ bytes: 10_000, ms: 4_000, speed: 2_500 });
});

test("meter: zero total reads as complete; no events gives an empty summary", () => {
  expect(createMeter(() => 0).update(0, 0).fraction).toBe(1);
  expect(createMeter(() => 0).summary()).toEqual({ bytes: 0, ms: 0, speed: 0 });
});

test("fileKind prefers the MIME type, then the extension", () => {
  expect(fileKind("a.bin", "image/png")).toBe("image");
  expect(fileKind("clip.mov", "video/quicktime")).toBe("video");
  expect(fileKind("song.mp3", "audio/mpeg")).toBe("audio");
  expect(fileKind("backup.tar.gz")).toBe("archive");
  expect(fileKind("notes.md")).toBe("text");
  expect(fileKind("photos/report.PDF")).toBe("text");
  expect(fileKind("data.bin", "application/octet-stream")).toBe("file");
});

test("summarizeFiles counts and totals", () => {
  expect(summarizeFiles([12])).toBe("1 file · 12 B");
  expect(summarizeFiles([1024 * 1024, 3 * 1024 * 1024 + 209_715])).toBe("2 files · 4.2 MB");
  expect(summarizeFiles([])).toBe("0 files · 0 B");
});

test("describeFiles names one file, a folder, or the first and a count", () => {
  expect(describeFiles(["photo.jpg"])).toBe("photo.jpg");
  expect(describeFiles(["photo.jpg", "b.txt", "c.txt"])).toBe("photo.jpg and 2 more");
  expect(describeFiles(["trip/a.jpg", "trip/sub/b.jpg"])).toBe("trip/");
  expect(describeFiles(["trip/a.jpg", "other.txt"])).toBe("trip/ and 1 more");
});

test("codeHint guides, confirms, corrects and explains", () => {
  expect(codeHint("")).toEqual({ tone: "muted", text: HINT_EMPTY });
  expect(codeHint("sapi kuda").tone).toBe("muted");
  expect(codeHint("sapi kuda").text).toBe("2 of 3 words…");
  expect(codeHint("sapi-kuda-kerbau").tone).toBe("ok");
  expect(codeHint("  SAPI kuda.kerbau ").tone).toBe("ok");
  expect(codeHint("sapi-kuda-kerbaw")).toEqual({
    tone: "info",
    text: "Did you mean sapi-kuda-kerbau? It will be corrected.",
  });
  const bad = codeHint("sapi-kuda-zzzzzz");
  expect(bad.tone).toBe("error");
  expect(bad.text).toContain("'zzzzzz'");
  expect(codeHint("sapi kuda kerbau sapi").tone).toBe("error");
});

test("transport badge: relay routes read as relay, lan (desktop only) as the local network", () => {
  expect(Object.keys(TRANSPORT).sort()).toEqual(["http", "lan", "ws"]);
  expect(transportInfo("lan")).toBe(TRANSPORT.lan);
  expect(TRANSPORT.lan.label).toBe("Local network");
  expect(transportInfo("ws")).toBe(TRANSPORT.ws);
  expect(transportInfo("http")).toBe(TRANSPORT.http);
  expect(transportInfo("carrier-pigeon")).toBe(TRANSPORT.ws);
  for (const via of ["ws", "http"]) {
    const { label, tip } = transportInfo(via);
    expect(label).toStartWith("Relay");
    expect(`${label} ${tip}`).not.toMatch(/LAN|direct/i);
  }
});

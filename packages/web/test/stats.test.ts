import { expect, test } from "bun:test";
import {
  formatBytes,
  formatCount,
  formatDate,
  formatDuration,
  formatPercent,
  formatSpeed,
} from "../src/scripts/stats.format.ts";
import { FIGURES, parseStats } from "../src/scripts/stats.ts";

// test-only: the example response from PLAN/stats.md.
const fixture = {
  since: "2026-12-06T07:36:00Z",
  uptimeSec: 12345,
  visitors: { total: 120, today: 9 },
  pageViews: { total: 410, today: 31 },
  transfers: { total: 88, today: 5, files: 61, text: 27, failed: 3 },
  transport: { lan: 40, ws: 45, http: 3 },
  bytes: { total: 5368709120, today: 104857600, lan: 3221225472, relay: 2147483648 },
  speed: { avgBps: 12500000, maxBps: 98000000 },
  wrongCodesBlocked: 2,
  activeRooms: 1,
};

test("formatBytes scales B..TB with one decimal", () => {
  expect(formatBytes(0)).toBe("0 B");
  expect(formatBytes(1023.4)).toBe("1023 B");
  expect(formatBytes(1536)).toBe("1.5 KB");
  expect(formatBytes(104857600)).toBe("100.0 MB");
  expect(formatBytes(5368709120)).toBe("5.0 GB");
  expect(formatBytes(3 * 1024 ** 4)).toBe("3.0 TB");
  expect(formatBytes(2048 * 1024 ** 4)).toBe("2048.0 TB");
  expect(formatSpeed(12500000)).toBe("11.9 MB/s");
});

test("formatCount writes small numbers in full and large ones compact", () => {
  expect(formatCount(0)).toBe("0");
  expect(formatCount(87.6)).toBe("88");
  expect(formatCount(9876)).toBe("9,876");
  expect(formatCount(12345)).toBe("12.3K");
  expect(formatCount(4_560_000)).toBe("4.6M");
});

test("formatPercent rounds and shows a dash for no data", () => {
  expect(formatPercent(40 / 88)).toBe("45%");
  expect(formatPercent(1)).toBe("100%");
  expect(formatPercent(Number.NaN)).toBe("—");
});

test("formatDuration keeps the two largest units", () => {
  expect(formatDuration(45.9)).toBe("45s");
  expect(formatDuration(720)).toBe("12m");
  expect(formatDuration(12345)).toBe("3h 25m");
  expect(formatDuration(7200)).toBe("2h");
  expect(formatDuration(3 * 86_400 + 4 * 3600 + 59)).toBe("3d 4h");
  expect(formatDuration(86_400)).toBe("1d");
  expect(formatDate(Date.parse(fixture.since))).toBe("Dec 6, 2026");
});

test("parseStats accepts the documented response", () => {
  const s = parseStats(structuredClone(fixture));
  expect(s?.transfers.total).toBe(88);
  if (!s) throw new Error("fixture rejected");
  expect(FIGURES.lanShare?.format(FIGURES.lanShare.get(s))).toBe("45%");
  expect(FIGURES.bytes?.format(FIGURES.bytes.get(s))).toBe("5.0 GB");
});

test("parseStats rejects anything that would render broken figures", () => {
  const broken: unknown[] = [
    null,
    "nope",
    [],
    { ...fixture, since: "yesterday" },
    { ...fixture, since: 1 },
    { ...fixture, uptimeSec: -1 },
    { ...fixture, activeRooms: "1" },
    { ...fixture, wrongCodesBlocked: undefined },
    { ...fixture, bytes: { ...fixture.bytes, total: Number.NaN } },
    { ...fixture, transport: { lan: 1, ws: 2 } },
    { ...fixture, speed: null },
  ];
  for (const b of broken) expect(parseStats(b)).toBeNull();
});

test("an idle relay shows a dash for the LAN share", () => {
  const s = parseStats({ ...fixture, transport: { lan: 0, ws: 0, http: 0 } });
  if (!s) throw new Error("idle fixture rejected");
  expect(FIGURES.lanShare?.format(FIGURES.lanShare.get(s))).toBe("—");
});

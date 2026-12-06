import { describe, expect, test } from "bun:test";
import {
  ERROR_INFO,
  ErrorCode,
  HEADER_SIZE,
  RECORD_SIZE,
  REPORT_MAX_BYTES,
  REPORT_MAX_DURATION_MS,
  WS_ACK_WINDOW,
  WS_SERVER_CAP,
} from "../src/index.ts";

describe("protocol", () => {
  test("every ErrorCode has an ERROR_INFO entry", () => {
    expect(Object.keys(ERROR_INFO).sort()).toEqual(Object.values(ErrorCode).sort());
  });

  test("HTTP status and exit codes match PLAN §2.6", () => {
    expect(ERROR_INFO.ROOM_CLAIMED).toEqual({ http: 409, exit: 1 });
    expect(ERROR_INFO.ROOM_EXPIRED.http).toBe(410);
    expect(ERROR_INFO.BUFFER_FULL).toEqual({ http: 429, exit: 6 });
    expect(ERROR_INFO.WRONG_CODE).toEqual({ http: null, exit: 3 });
    expect(ERROR_INFO.FORBIDDEN_ORIGIN).toEqual({ http: 403, exit: 1 });
    expect(ERROR_INFO.INTEGRITY.exit).toBe(4);
    expect(ERROR_INFO.REJECTED.exit).toBe(5);
    expect(ERROR_INFO.UNSAFE_ARCHIVE.exit).toBe(7);
  });

  test("sender report bounds are 1 TiB and 7 days", () => {
    expect(REPORT_MAX_BYTES).toBe(1024 ** 4);
    expect(REPORT_MAX_DURATION_MS).toBe(604_800_000);
  });

  test("size constants match the spec", () => {
    expect(RECORD_SIZE).toBe(65536);
    expect(HEADER_SIZE).toBe(52);
    expect(WS_ACK_WINDOW).toBeLessThan(WS_SERVER_CAP);
  });
});

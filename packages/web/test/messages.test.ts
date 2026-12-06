import { expect, test } from "bun:test";
import { ErrorCode } from "../../shared/src/index.ts";
import {
  BACKGROUND_STOPPED,
  BROWSER_TOO_OLD,
  MESSAGE_CODES,
  TOO_BIG_FOR_BROWSER,
  webMessage,
} from "../src/app/messages.ts";

test("every protocol ErrorCode and NETWORK has a message, and nothing extra", () => {
  expect([...MESSAGE_CODES].sort()).toEqual([...Object.values(ErrorCode), "NETWORK"].sort());
});

test("messages are one plain sentence and never mention the CLI's run/exit wording", () => {
  for (const code of MESSAGE_CODES) {
    for (const role of ["send", "receive"] as const) {
      const m = webMessage(code, role);
      expect(m, code).toMatch(/[.]$/);
      expect(m, code).not.toMatch(/\brun send\b|exit/i);
    }
  }
});

test("the sender hears role-specific sentences; unknown codes get a generic one", () => {
  expect(webMessage("WRONG_CODE", "send")).toContain("cancelled for safety");
  expect(webMessage("WRONG_CODE", "receive")).toContain("Wrong code");
  expect(webMessage("NOPE", "receive")).toBe("The transfer failed — try again.");
});

test("fixed sentences from the plan", () => {
  expect(BROWSER_TOO_OLD).toContain("update your browser or use the CLI");
  expect(BACKGROUND_STOPPED).toBe(
    "The transfer stopped while this tab was in the background — start again.",
  );
  expect(TOO_BIG_FOR_BROWSER).toContain("use Chrome or the CLI");
});

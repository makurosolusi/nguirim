import { describe, expect, test } from "bun:test";
import { run } from "../../src/main.ts";
import {
  createFakeTransport,
  createTestRuntime,
  stderrText,
  stdoutText,
  TEST_CODE,
} from "./cli.harness.ts";

const clipboard = { read: async () => "", write: async () => {} };

async function pair(
  sendArgs: string[],
  recvArgs: string[],
  recvRt: Parameters<typeof createTestRuntime>[1] = {},
  tweak?: (t: ReturnType<typeof createFakeTransport>["transport"]) => void,
) {
  const fake = createFakeTransport();
  tweak?.(fake.transport);
  const s = createTestRuntime(fake.transport);
  const r = createTestRuntime(fake.transport, recvRt);
  const [, recvExit] = await Promise.all([run(sendArgs, s.rt), run(recvArgs, r.rt)]);
  return { r, recvExit };
}

describe("review fixes", () => {
  test('send -t "-5 degrees" sends the text instead of failing to parse', async () => {
    const { r, recvExit } = await pair(["send", "-t", "-5 degrees"], [TEST_CODE]);
    expect(recvExit).toBe(0);
    expect(stdoutText(r.cap)).toBe("-5 degrees");
  });

  test("the clipboard confirmation respects --quiet", async () => {
    const loud = await pair(["send", "-t", "x"], ["-c", TEST_CODE], { clipboard });
    expect(stderrText(loud.r.cap)).toContain("Copied to the clipboard.");
    const quiet = await pair(["send", "-t", "x"], ["-c", "-q", TEST_CODE], { clipboard });
    expect(stderrText(quiet.r.cap)).not.toContain("Copied");
  });

  test("a failing reject() still surfaces the original error", async () => {
    const { r, recvExit } = await pair(
      ["send", "-t", "x"],
      ["--ask", TEST_CODE],
      { ask: async () => false },
      (t) => {
        const real = t.startReceive;
        t.startReceive = async (o) => {
          const s = await real(o);
          const realReject = s.reject;
          s.reject = async () => {
            await realReject(); // lets the fake sender finish
            throw new Error("socket closed");
          };
          return s;
        };
      },
    );
    expect(recvExit).toBe(5);
    expect(stderrText(r.cap)).toContain("Declined");
  });
});

import { describe, expect, test } from "bun:test";
import { CodeError, ERROR_INFO, ErrorCode } from "@nguirim/shared";
import { ArchiveError } from "../../src/archive/archive.error.ts";
import { pickClipboardTools } from "../../src/io/clipboard.service.ts";
import {
  CliError,
  describeError,
  stripControl,
  stripTerminalControl,
} from "../../src/io/exit.service.ts";
import { formatBytes } from "../../src/io/format.view.ts";
import { createProgress } from "../../src/io/progress.view.ts";
import { spoolToTemp } from "../../src/io/stdin.service.ts";
import { askYesNo } from "../../src/io/tty.service.ts";

describe("clipboard tool selection", () => {
  const has =
    (...bins: string[]) =>
    (b: string) =>
      bins.includes(b) ? `/bin/${b}` : null;

  test("macOS uses pbcopy/pbpaste", () => {
    expect(pickClipboardTools("darwin", {}, has())).toEqual({
      read: ["pbpaste"],
      write: ["pbcopy"],
    });
  });

  test("Windows uses powershell Get-/Set-Clipboard", () => {
    const t = pickClipboardTools("win32", {}, has());
    expect(t.read[0]).toBe("powershell");
    expect(t.read.join(" ")).toContain("Get-Clipboard");
    expect(t.write.join(" ")).toContain("Set-Clipboard");
  });

  test("Linux prefers wl-clipboard, then xclip, then xsel", () => {
    expect(
      pickClipboardTools("linux", { WAYLAND_DISPLAY: "w0" }, has("wl-copy", "wl-paste", "xclip"))
        .write,
    ).toEqual(["wl-copy"]);
    expect(pickClipboardTools("linux", {}, has("xclip", "xsel")).write[0]).toBe("xclip");
    expect(pickClipboardTools("linux", {}, has("xsel")).write[0]).toBe("xsel");
  });

  test("Linux ignores wl-clipboard unless WAYLAND_DISPLAY is set", () => {
    expect(pickClipboardTools("linux", {}, has("wl-copy", "wl-paste", "xclip")).write[0]).toBe(
      "xclip",
    );
  });

  test("Linux without any tool names what to install", () => {
    expect(() => pickClipboardTools("linux", {}, has())).toThrow(/Install wl-clipboard or xclip/);
  });

  test("Termux (TERMUX_VERSION or PREFIX) uses termux-api before the Linux tools", () => {
    const tools = has("termux-clipboard-get", "termux-clipboard-set", "xclip");
    expect(pickClipboardTools("linux", { TERMUX_VERSION: "0.118" }, tools).read).toEqual([
      "termux-clipboard-get",
    ]);
    const viaPrefix = { PREFIX: "/data/data/com.termux/files/usr" };
    expect(pickClipboardTools("android", viaPrefix, tools).write).toEqual(["termux-clipboard-set"]);
  });

  test("Termux without Termux:API gives the install hint", () => {
    expect(() => pickClipboardTools("linux", { TERMUX_VERSION: "1" }, has())).toThrow(
      "Install Termux:API (pkg install termux-api) to use the clipboard.",
    );
  });
});

describe("control characters", () => {
  test("stripTerminalControl keeps newline and tab, drops C0, DEL and C1", () => {
    expect(stripTerminalControl("a\u001b[0mb\tc\nd\u0007\u007f\u0085e")).toBe("a[0mb\tc\nde");
  });

  test("stripControl drops everything including newlines", () => {
    expect(stripControl("a\nb\u001bc")).toBe("abc");
  });
});

describe("error to exit code", () => {
  const expected: Record<string, number> = {
    BAD_REQUEST: 2,
    UNAUTHORIZED: 1,
    ROOM_NOT_FOUND: 1,
    ROOM_EXPIRED: 1,
    ROOM_CLAIMED: 1,
    TOO_LARGE: 1,
    RATE_LIMITED: 6,
    BUFFER_FULL: 6,
    ROOMS_FULL: 6,
    FORBIDDEN_ORIGIN: 1,
    WRONG_CODE: 3,
    INTEGRITY: 4,
    REJECTED: 5,
    UNSAFE_ARCHIVE: 7,
    INTERNAL: 1,
  };

  test.each(Object.values(ErrorCode))(
    "%s maps through ERROR_INFO and prints only its message",
    (code) => {
      const d = describeError(new ArchiveError(code, "one sentence"));
      expect(d).toEqual({ exit: expected[code] as number, message: "one sentence" });
      expect(d.exit).toBe(ERROR_INFO[code].exit);
    },
  );

  test("NETWORK exits 6, CodeError 2, ENOENT 2, EACCES 1, unknown 1", () => {
    expect(describeError(new CliError("NETWORK", "offline")).exit).toBe(6);
    expect(describeError(new CodeError("bad", "shape")).exit).toBe(2);
    expect(describeError(Object.assign(new Error("x"), { code: "ENOENT", path: "a.txt" }))).toEqual(
      {
        exit: 2,
        message: "Cannot find a.txt.",
      },
    );
    expect(describeError(Object.assign(new Error("x"), { code: "EACCES", path: "/p" })).exit).toBe(
      1,
    );
    expect(describeError(new Error("boom"))).toEqual({
      exit: 1,
      message: "Unexpected error: boom",
    });
    expect(describeError("weird").exit).toBe(1);
  });

  test("control characters never reach the message", () => {
    expect(describeError(new CliError("NETWORK", "bad\u001b[2Jname")).message).toBe("bad[2Jname");
  });
});

describe("progress view", () => {
  test("renders nothing when disabled (non-TTY or --quiet)", () => {
    const out: string[] = [];
    const p = createProgress(false, (s) => out.push(s));
    p.update(5, 10);
    p.finish();
    expect(out).toEqual([]);
  });

  test("throttles to ~10/s, always renders completion, uses no escape codes (NO_COLOR safe)", () => {
    const out: string[] = [];
    let t = 1000;
    const p = createProgress(
      true,
      (s) => out.push(s),
      () => t,
    );
    p.update(0, 100);
    t += 10;
    p.update(10, 100); // throttled
    expect(out).toHaveLength(1);
    t += 200;
    p.update(50, 100);
    expect(out).toHaveLength(2);
    expect(out[1]).toContain("50%");
    t += 1;
    p.update(100, 100); // completion bypasses the throttle
    expect(out).toHaveLength(3);
    expect(out[2]).toContain("100%");
    p.finish();
    expect(out.join("")).not.toContain("\u001b");
    expect(out.at(-1)).toMatch(/^\r +\r$/);
  });
});

describe("tty prompt", () => {
  test.each([
    ["", true],
    ["y", true],
    ["Yes", true],
    ["n", false],
    ["No", false],
  ])("answer %p -> %p", async (answer, want) => {
    const shown: string[] = [];
    expect(
      await askYesNo(
        "Receive? [Y/n] ",
        (s) => shown.push(s),
        async () => answer,
      ),
    ).toBe(want);
    expect(shown).toEqual(["Receive? [Y/n] "]);
  });
});

describe("misc", () => {
  test("formatBytes", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  test("spoolToTemp stops with TOO_LARGE past the limit", async () => {
    const err = await spoolToTemp(new Blob(["0123456789"]).stream(), undefined, 5).catch((e) => e);
    expect(describeError(err)).toEqual({
      exit: 1,
      message: "Input is larger than the 2 GiB limit — send it as a file instead.",
    });
  });

  test("spoolToTemp honours an aborted signal", async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(spoolToTemp(new Blob(["x"]).stream(), abort.signal)).rejects.toThrow();
  });

  test("spoolToTemp learns the size and can be re-read", async () => {
    const spool = await spoolToTemp(new Blob(["hello ", "world"]).stream());
    expect(spool.size).toBe(11);
    expect(await new Response(spool.stream()).text()).toBe("hello world");
    await spool.cleanup();
  });
});

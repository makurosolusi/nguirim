import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanupOldExecutable, replaceExecutable } from "../../src/update/exe-replace.service.ts";

let dir: string;
let exe: string;
let next: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nguirim-replace-"));
  exe = join(dir, "nguirim.exe");
  next = join(dir, "new");
  writeFileSync(exe, "old");
  writeFileSync(next, "new");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("replaceExecutable", () => {
  test("POSIX renames over the exe and makes it executable", async () => {
    await replaceExecutable(exe, next, "linux");
    expect(readFileSync(exe, "utf8")).toBe("new");
    expect(existsSync(next)).toBe(false);
    expect(statSync(exe).mode & 0o777).toBe(0o755);
    expect(existsSync(`${exe}.old`)).toBe(false);
  });

  test("Windows moves the running exe to .old first, then cleanup removes it", async () => {
    await replaceExecutable(exe, next, "win32");
    expect(readFileSync(exe, "utf8")).toBe("new");
    expect(readFileSync(`${exe}.old`, "utf8")).toBe("old");
    await cleanupOldExecutable(exe);
    expect(existsSync(`${exe}.old`)).toBe(false);
  });

  test("Windows replaces a stale .old from an earlier update", async () => {
    writeFileSync(`${exe}.old`, "ancient");
    await replaceExecutable(exe, next, "win32");
    expect(readFileSync(`${exe}.old`, "utf8")).toBe("old");
  });

  test("Windows restores the original exe when moving the new one in fails", async () => {
    const failing = {
      rename: ((from: string, to: string) =>
        from === next ? Promise.reject(new Error("locked")) : rename(from, to)) as typeof rename,
      rm: (await import("node:fs/promises")).rm,
      chmod: (await import("node:fs/promises")).chmod,
    };
    await expect(replaceExecutable(exe, next, "win32", failing)).rejects.toThrow("locked");
    expect(readFileSync(exe, "utf8")).toBe("old");
  });

  test("cleanup is silent when there is nothing to remove", async () => {
    await expect(cleanupOldExecutable(exe)).resolves.toBeUndefined();
  });
});

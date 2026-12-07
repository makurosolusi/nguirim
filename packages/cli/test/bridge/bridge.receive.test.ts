/** Receive-side guarantees with a scripted receiver session: nothing written unless accepted, clean failures. */

import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCommand } from "../../src/bridge/bridge.protocol.ts";
import { saveText } from "../../src/bridge/bridge-receive.service.ts";
import {
  cliTransportEnv,
  type OfferInfo,
  type ReceiveSession,
  type Transport,
} from "../../src/transport/transport.env.ts";
import { rawTar, sandbox, streamOf } from "../archive/tar-builder.helper.ts";
import { startBridge } from "./bridge.harness.ts";

const server = new URL("http://127.0.0.1:1"); // never dialled: the transport is scripted

interface Script {
  offer: OfferInfo;
  /** Called by `accept`; feeds the sink. */
  body?: () => ReadableStream<Uint8Array>;
  beforeOffer?: (signal: AbortSignal | undefined) => Promise<void>;
}

function scripted(script: Script) {
  const log = { accepted: false, rejected: false };
  const transport: Transport = {
    startSend: () => Promise.reject(new Error("not a sender")),
    async startReceive(opts) {
      await script.beforeOffer?.(opts.signal);
      const session: ReceiveSession = {
        offer: script.offer,
        async accept(sink) {
          log.accepted = true;
          await sink(script.body?.() ?? new Blob([]).stream());
        },
        async reject() {
          log.rejected = true;
        },
      };
      return session;
    },
  };
  return { transport, log };
}

const files = (bytes: number, name = "f"): OfferInfo => ({
  kind: "files",
  name,
  fileCount: 1,
  bytes,
});
const receiveCmd = (dest: string) =>
  ({ t: "receive", code: "sapi-kuda-kerbau", dest, offline: false }) as const;

describe("bridge receive", () => {
  test("offer names pass through stripControl", async () => {
    const { root, dest } = await sandbox();
    const { transport } = scripted({ offer: files(10, "a\u001b[31mb\nc\u0000") });
    const b = startBridge({ server, transport });
    b.send(receiveCmd(dest));
    expect((await b.waitFor("offer")).offer.name).toBe("a[31mbc");
    b.eof();
    await b.exit;
    await rm(root, { recursive: true, force: true });
  });

  test("not enough free space: decline the sender, fatal TOO_LARGE, nothing written", async () => {
    const { root, dest } = await sandbox();
    const { transport, log } = scripted({ offer: files(2 ** 52) });
    const b = startBridge({ server, transport });
    b.send(receiveCmd(dest));
    await b.waitFor("offer");
    b.send({ t: "accept" });
    expect(await b.waitFor("error")).toMatchObject({ code: "TOO_LARGE", fatal: true });
    expect(await b.exit).toBe(1);
    expect(log).toEqual({ accepted: false, rejected: true });
    expect(await readdir(dest)).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });

  for (const how of ["cancel", "eof"] as const) {
    test(`${how} while the offer is pending: done cancelled, accept never called, nothing written`, async () => {
      const { root, dest } = await sandbox();
      const { transport, log } = scripted({ offer: files(10) });
      const b = startBridge({ server, transport });
      b.send(receiveCmd(dest));
      await b.waitFor("offer");
      if (how === "cancel") b.send({ t: "cancel" });
      else b.eof();
      expect(await b.waitFor("done")).toEqual({ t: "done", cancelled: true });
      expect(await b.exit).toBe(0);
      expect(log.accepted).toBe(false);
      expect(await readdir(root)).toEqual(["dest"]);
      expect(await readdir(dest)).toEqual([]);
      await rm(root, { recursive: true, force: true });
    });
  }

  test("cancel with no running job exits 0", async () => {
    const b = startBridge({ server, transport: scripted({ offer: files(1) }).transport });
    b.send({ t: "cancel" });
    expect(await b.exit).toBe(0);
  });

  test("a source error mid-extract is a fatal error and leaves no files", async () => {
    const { root, dest } = await sandbox();
    const tar = rawTar([
      { name: "ok.txt", body: "x".repeat(5000) },
      { name: "two.txt", body: "y".repeat(5000) },
    ]);
    const { transport } = scripted({ offer: files(10_000), body: () => streamOf(tar, 1000, 3000) });
    const b = startBridge({ server, transport });
    b.send(receiveCmd(dest));
    await b.waitFor("offer");
    b.send({ t: "accept" });
    expect(await b.waitFor("error")).toMatchObject({ fatal: true });
    expect(await b.exit).toBe(1);
    expect(await readdir(dest)).toEqual([]);
    await rm(root, { recursive: true, force: true });
  });

  test("a traversal archive is refused with UNSAFE_ARCHIVE and nothing lands anywhere", async () => {
    const { root, dest } = await sandbox();
    const tar = rawTar([{ name: "../evil.txt", body: "x" }]);
    const { transport } = scripted({ offer: files(1), body: () => streamOf(tar) });
    const b = startBridge({ server, transport });
    b.send(receiveCmd(dest));
    await b.waitFor("offer");
    b.send({ t: "accept" });
    expect(await b.waitFor("error")).toMatchObject({ code: "UNSAFE_ARCHIVE", fatal: true });
    expect(await b.exit).toBe(1);
    expect(await readdir(dest)).toEqual([]);
    expect(await readdir(root)).toEqual(["dest"]);
    expect(b.stderr.join("")).toBe("");
    await rm(root, { recursive: true, force: true });
  });

  test("lan unreachable is reported when hints exist and none answers; dial is restored afterwards", async () => {
    const lan = cliTransportEnv.lan;
    if (!lan) throw new Error("CLI transport has no LAN capability");
    const original = lan.dial;
    const { transport } = scripted({
      offer: files(1),
      beforeOffer: async (signal) => {
        // Port 1 on loopback refuses connections: a hint that never answers.
        const socket = await lan.dial(
          [{ host: "127.0.0.1", port: 1 }],
          new Uint8Array(32),
          signal as AbortSignal,
        );
        expect(socket).toBeNull();
      },
    });
    const b = startBridge({ server, transport });
    b.send(receiveCmd(tmpdir()));
    await b.waitFor("offer");
    expect(b.events).toContainEqual({ t: "lan", status: "unreachable" });
    expect(lan.dial).not.toBe(original); // patched while the receive runs
    b.eof();
    await b.exit;
    expect(lan.dial).toBe(original);
  });
});

describe("saveText", () => {
  test("a hard-link failure falls back to copy; a taken name moves on to the next", async () => {
    const dest = await mkdtemp(join(tmpdir(), "bridge-text-"));
    try {
      await writeFile(join(dest, "text.txt"), "old");
      const noLinks = (async () => {
        throw Object.assign(new Error("no links"), { code: "EPERM" });
      }) as unknown as typeof import("node:fs/promises").link;
      const path = await saveText(new Blob(["new"]).stream(), dest, noLinks);
      expect(path).toBe(join(dest, "text (1).txt"));
      expect((await readdir(dest)).sort()).toEqual(["text (1).txt", "text.txt"]);
      expect(await Bun.file(join(dest, "text.txt")).text()).toBe("old");
      expect(await Bun.file(path).text()).toBe("new");
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });
});

describe("parseCommand paths", () => {
  test.skipIf(process.platform === "win32")("a Windows drive path is not absolute on POSIX", () => {
    expect(parseCommand(JSON.stringify({ t: "send", paths: ["C:\\x"] }))).toMatchObject({
      ok: false,
    });
    expect(parseCommand(JSON.stringify({ t: "plan", paths: ["relative/x"] }))).toMatchObject({
      ok: false,
    });
  });
});

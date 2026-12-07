/** Bridge `send` and `plan`: same offers as `send.command.ts`, reported as JSON events. */

import { lstat } from "node:fs/promises";
import { basename } from "node:path";
import type { BridgeEvent, PlanItem } from "@nguirim/core";
import { createTarStream, planTar } from "../archive/tar-writer.service.ts";
import { spoolFromBytes } from "../io/stdin.service.ts";
import type { OfferInfo, SendSession } from "../transport/transport.env.ts";
import type { Job } from "./bridge.protocol.ts";

type Done = Extract<BridgeEvent, { t: "done" }>;
type SendCommand = { paths: string[] } | { text: string };

/**
 * Opens the sender session and announces its code. The only place that picks a rendezvous:
 * offline-with-code (no relay) would be chosen here from the command's `offline` flag.
 */
async function openSession(job: Job): Promise<SendSession> {
  const session = await job.transport.startSend({
    server: job.server,
    onEvent: job.onEvent,
    signal: job.signal,
  });
  job.emitter.emit({ t: "code", code: session.code, offline: false });
  return session;
}

/** Sizes of each path for the file list (content bytes, file count). */
export async function planPaths(paths: string[]): Promise<Extract<BridgeEvent, { t: "plan" }>> {
  const items: PlanItem[] = [];
  for (const path of paths) {
    const plan = await planTar([path]);
    const isDir = (await lstat(path)).isDirectory();
    items.push({
      path,
      name: basename(path),
      kind: isDir ? "dir" : "file",
      bytes: plan.entries.reduce((n, e) => n + e.size, 0),
      fileCount: plan.entries.filter((e) => e.kind === "file").length,
    });
  }
  return {
    t: "plan",
    items,
    bytes: items.reduce((n, i) => n + i.bytes, 0),
    fileCount: items.reduce((n, i) => n + i.fileCount, 0),
  };
}

async function source(
  cmd: SendCommand,
): Promise<{ offer: OfferInfo; payload: () => ReadableStream<Uint8Array> }> {
  if ("text" in cmd) {
    const spool = spoolFromBytes(new TextEncoder().encode(cmd.text));
    return {
      offer: { kind: "text", name: "text", fileCount: 1, bytes: spool.size },
      payload: spool.stream,
    };
  }
  const plan = await planTar(cmd.paths);
  const name =
    cmd.paths.length === 1 ? basename(cmd.paths[0] as string) : `${cmd.paths.length} items`;
  return {
    offer: {
      kind: "files",
      name,
      fileCount: plan.entries.filter((e) => e.kind === "file").length,
      bytes: plan.totalBytes,
      size: plan.entries.reduce((n, e) => n + e.size, 0),
    },
    payload: () => createTarStream(plan),
  };
}

/** Plans the source, waits for the receiver and streams; resolves with the `done` event. */
export async function runBridgeSend(cmd: SendCommand, job: Job): Promise<Done> {
  const { offer, payload } = await source(cmd);
  const session = await openSession(job);
  await session.transfer(offer, payload);
  const via = job.via();
  return via ? { t: "done", via } : { t: "done" };
}

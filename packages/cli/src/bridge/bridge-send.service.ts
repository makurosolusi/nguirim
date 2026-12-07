/** Bridge `send` and `plan`: same offers as `send.command.ts`, reported as JSON events. */

import { lstat } from "node:fs/promises";
import { basename } from "node:path";
import { type BridgeEvent, type PlanItem, TransferError } from "@nguirim/core";
import { createTarStream, planTar } from "../archive/tar-writer.service.ts";
import { spoolFromBytes } from "../io/stdin.service.ts";
import { defaultOfflineNet } from "../offline/offline-discovery.service.ts";
import { boundedRelaySend } from "../offline/offline-relay.service.ts";
import { offlineSendRendezvous } from "../offline/offline-rendezvous.service.ts";
import type { OfferInfo, SendSession } from "../transport/transport.env.ts";
import type { Job } from "./bridge.protocol.ts";

type Done = Extract<BridgeEvent, { t: "done" }>;
type SendCommand = ({ paths: string[] } | { text: string }) & { offline?: boolean };

/**
 * Opens the sender session and announces its code. With `offline`, a relay that cannot be reached
 * (NETWORK, or no answer within OFFLINE_RELAY_TIMEOUT_MS) falls back to the offline rendezvous.
 */
async function openSession(cmd: SendCommand, job: Job): Promise<SendSession> {
  const opts = { server: job.server, onEvent: job.onEvent, signal: job.signal };
  try {
    const relay = cmd.offline ? { ...opts, rendezvous: boundedRelaySend() } : opts;
    const session = await job.transport.startSend(relay);
    job.emitter.emit({ t: "code", code: session.code, offline: false });
    return session;
  } catch (err) {
    const network = err instanceof TransferError && err.code === "NETWORK";
    if (!cmd.offline || !network || job.signal.aborted) throw err;
  }
  job.log("relay unreachable; offering the transfer on the local network");
  const session = await job.transport.startSend({
    ...opts,
    rendezvous: offlineSendRendezvous(defaultOfflineNet, job.log),
  });
  job.emitter.emit({ t: "code", code: session.code, offline: true });
  job.emitter.emit({ t: "mode", offline: true });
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
  const session = await openSession(cmd, job);
  await session.transfer(offer, payload);
  const via = job.via();
  return via ? { t: "done", via } : { t: "done" };
}

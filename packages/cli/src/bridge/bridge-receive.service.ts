/** Bridge `receive`: nothing is written before `accept`; files go through a temp folder inside dest. */

import { constants, copyFile, link, mkdir, mkdtemp, open, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { type BridgeEvent, TMP_PREFIX, TransferError } from "@nguirim/core";
import { ErrorCode, parseCode } from "@nguirim/shared";
import { extractTar, hasFreeSpace, writeFully } from "../archive/extract.service.ts";
import { CliError, stripControl } from "../io/exit.service.ts";
import { formatBytes } from "../io/format.view.ts";
import { discover } from "../offline/offline-discovery.service.ts";
import { boundedRelayReceive } from "../offline/offline-relay.service.ts";
import { offlineReceiveRendezvous } from "../offline/offline-rendezvous.service.ts";
import { cliTransportEnv, type ReceiveSession } from "../transport/transport.env.ts";
import { type Job, MAX_TEXT_BYTES, whenAborted } from "./bridge.protocol.ts";

type Done = Extract<BridgeEvent, { t: "done" }>;
type ReceiveCommand = { code: string; dest: string; offline?: boolean };

const TEXT_FILE = "text";
const TEXT_EXT = ".txt";
const MAX_RENAME_ATTEMPTS = 10_000;

/**
 * Opens the receiver session. With `offline`, discovery on the local network runs first
 * (OFFLINE_DISCOVERY_MS). If nobody answers or no candidate pairs (wrong code, unreachable, junk),
 * the relay is still tried, bounded to OFFLINE_RELAY_TIMEOUT_MS; if that fails too, an offline
 * WRONG_CODE is the more useful error to show.
 */
async function openSession(cmd: ReceiveCommand, job: Job): Promise<ReceiveSession> {
  const { nameplate, password } = parseCode(cmd.code);
  const opts = {
    server: job.server,
    code: `${nameplate}-${password}`,
    onEvent: job.onEvent,
    signal: job.signal,
  };
  if (!cmd.offline) return job.transport.startReceive(opts);
  let offlineError: unknown = null;
  const found = await discover(nameplate, { signal: job.signal });
  if (found.length > 0) {
    try {
      const session = await job.transport.startReceive({
        ...opts,
        rendezvous: offlineReceiveRendezvous(found),
      });
      job.emitter.emit({ t: "mode", offline: true });
      return session;
    } catch (err) {
      if (job.signal.aborted) throw err;
      offlineError = err;
      job.log("no sender on the local network paired; trying the relay");
    }
  }
  try {
    return await job.transport.startReceive({ ...opts, rendezvous: boundedRelayReceive() });
  } catch (relayError) {
    const wrong = offlineError instanceof TransferError && offlineError.code === "WRONG_CODE";
    throw wrong && !job.signal.aborted ? offlineError : relayError;
  }
}

/** Reports `lan unreachable` when the sender offered LAN addresses but none answered (real transport only). */
function watchLan(job: Job): () => void {
  const lan = cliTransportEnv.lan;
  if (!lan) return () => undefined;
  const dial = lan.dial;
  lan.dial = async (hints, key, signal) => {
    const socket = await dial(hints, key, signal);
    if (!socket && hints.length > 0) job.emitter.emit({ t: "lan", status: "unreachable" });
    return socket;
  };
  return () => {
    lan.dial = dial;
  };
}

/** Writes a long text as `text.txt` in dest without overwriting; returns the final path. */
export async function saveText(
  plain: ReadableStream<Uint8Array>,
  dest: string,
  linkFile: typeof link = link, // injectable so tests can simulate a filesystem without hard links
): Promise<string> {
  await mkdir(dest, { recursive: true });
  const tmp = await mkdtemp(join(dest, TMP_PREFIX));
  try {
    const part = join(tmp, "text");
    const fh = await open(part, "wx", 0o644);
    try {
      for await (const chunk of plain) await writeFully(fh, chunk);
    } finally {
      await fh.close();
    }
    for (let n = 0; n < MAX_RENAME_ATTEMPTS; n++) {
      const target = join(dest, `${TEXT_FILE}${n === 0 ? "" : ` (${n})`}${TEXT_EXT}`);
      try {
        await linkFile(part, target);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EEXIST") continue;
        try {
          await copyFile(part, target, constants.COPYFILE_EXCL); // filesystem without hard links
        } catch (copyErr) {
          if ((copyErr as NodeJS.ErrnoException).code === "EEXIST") continue;
          throw copyErr;
        }
      }
      await unlink(part);
      return target;
    }
    throw new CliError(ErrorCode.INTERNAL, "No free name for the received text.");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function declineWith(session: ReceiveSession, error: CliError): Promise<never> {
  try {
    await session.reject();
  } catch (rejectErr) {
    error.cause = rejectErr; // surface the original reason; keep the failed reject as its cause
  }
  throw error;
}

/** Pairs, shows the offer, waits for accept/decline, then receives; resolves with the `done` event. */
export async function runBridgeReceive(cmd: ReceiveCommand, job: Job): Promise<Done> {
  const restore = watchLan(job);
  try {
    const session = await openSession(cmd, job);
    const { offer } = session;
    job.emitter.emit({ t: "offer", offer: { ...offer, name: stripControl(offer.name) } });
    job.decision.open();
    if (!(await Promise.race([job.decision.result, whenAborted(job.signal)]))) {
      await session.reject();
      return { t: "done", declined: true };
    }
    if (offer.kind === "text" && offer.bytes <= MAX_TEXT_BYTES) {
      let text = "";
      await session.accept(async (plain) => {
        text = await new Response(plain).text();
      });
      return withVia(job, { t: "done", text });
    }
    if (!(await hasFreeSpace(cmd.dest, offer.bytes)))
      await declineWith(
        session,
        new CliError(
          ErrorCode.TOO_LARGE,
          `Not enough free disk space for ${formatBytes(offer.bytes)} — free some space and try again.`,
        ),
      );
    let items: string[] = [];
    await session.accept(async (plain) => {
      items =
        offer.kind === "text"
          ? [await saveText(plain, cmd.dest)]
          : (
              await extractTar(plain, cmd.dest, {
                maxBytes: offer.bytes,
                force: false,
                warn: () => job.log("could not clean a temporary folder"),
              })
            ).items.map((name) => join(cmd.dest, name));
    });
    return withVia(job, { t: "done", items });
  } finally {
    restore();
  }
}

function withVia(job: Job, done: Done): Done {
  const via = job.via();
  return via ? { ...done, via } : done;
}

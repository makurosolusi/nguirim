// Runs bridge processes over the IPC: routes `bridge`/`bridge-exit` lines by id, checks the version (pure).
import type { BridgeCommand, BridgeEvent } from "@nguirim/core";
import type { Ipc } from "./bridge.ipc.ts";
import { REINSTALL, STOPPED } from "./desktop.messages.ts";

/**
 * Core's BRIDGE_PROTOCOL_VERSION, copied: a value import of @nguirim/core would bundle its crypto
 * (~45 KB) into the window. test/bridge.hub.test.ts keeps the two equal.
 */
export const BRIDGE_PROTOCOL_VERSION = 1;

/** A bridge `error` event. */
export type BridgeErrorEvent = Extract<BridgeEvent, { t: "error" }>;

/** One running bridge process. */
export interface BridgeRun {
  readonly id: string;
  /** Write one command; rejects when the process is gone. */
  write(cmd: BridgeCommand): Promise<void>;
}

/**
 * Starts bridge processes; events after `ready` reach `onEvent` with the run (events can arrive
 * before `start` resolves), ending with `done` or a fatal error.
 */
export interface BridgeHub {
  start(
    server: string,
    cmd: BridgeCommand,
    onEvent: (ev: BridgeEvent, run: BridgeRun) => void,
  ): Promise<BridgeRun>;
  /** One-shot command (`plan`, `probe`): resolves with the first event of type `t`. */
  request<T extends BridgeEvent["t"]>(
    server: string,
    cmd: BridgeCommand,
    t: T,
  ): Promise<Extract<BridgeEvent, { t: T }>>;
}

/** Error thrown by `request` when the bridge answers with an error. */
export class BridgeError extends Error {
  override name = "BridgeError";
  constructor(readonly event: BridgeErrorEvent) {
    super(event.message);
  }
}

const fatal = (message: string): BridgeErrorEvent => ({
  t: "error",
  code: "BAD_COMMAND",
  message,
  fatal: true,
});

/** Listen once for every bridge line and exit, then hand out runs. */
export async function createBridgeHub(
  ipc: Ipc,
  newId: () => string = () => crypto.randomUUID(),
): Promise<BridgeHub> {
  const runs = new Map<string, { line(raw: string): void; exit(): void }>();
  await ipc.listen("bridge", ({ id, line }) => runs.get(id)?.line(line));
  await ipc.listen("bridge-exit", ({ id }) => runs.get(id)?.exit());

  const start: BridgeHub["start"] = async (server, cmd, onEvent) => {
    const id = newId();
    let ready = false;
    let ended = false;
    const write = (c: BridgeCommand) =>
      ipc.invoke("transfer_write", { id, line: JSON.stringify(c) });
    const run: BridgeRun = { id, write };
    const end = (ev: BridgeEvent) => {
      ended = true;
      onEvent(ev, run);
    };
    runs.set(id, {
      line(raw) {
        if (ended) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          // The line may hold file names: log only that it was dropped, never its text.
          return console.warn(`bridge ${id}: ignored a line that is not JSON`);
        }
        if (
          !parsed ||
          typeof parsed !== "object" ||
          typeof (parsed as { t?: unknown }).t !== "string"
        )
          return console.warn(`bridge ${id}: ignored a line that is not an event object`);
        const ev = parsed as BridgeEvent;
        if (!ready) {
          if (ev.t !== "ready") return console.warn(`bridge ${id}: event before ready ignored`);
          ready = true;
          if (ev.v === BRIDGE_PROTOCOL_VERSION) return;
          end(fatal(REINSTALL));
          void write({ t: "cancel" }).catch((e: unknown) =>
            console.warn(`bridge ${id}: cancel after version mismatch failed: ${String(e)}`),
          );
          return;
        }
        if (ev.t === "done" || (ev.t === "error" && ev.fatal)) end(ev);
        else onEvent(ev, run);
      },
      exit() {
        runs.delete(id);
        if (!ended) end(fatal(STOPPED));
      },
    });
    try {
      await ipc.invoke("transfer_start", { id, server, commandLine: JSON.stringify(cmd) });
    } catch (err) {
      runs.delete(id);
      throw new Error(`start bridge ${cmd.t} (${id}): ${String(err)}`, { cause: err });
    }
    return run;
  };

  return {
    start,
    request: (server, cmd, t) =>
      new Promise((resolve, reject) => {
        start(server, cmd, (ev) => {
          if (ev.t === t) resolve(ev as never);
          else if (ev.t === "error") reject(new BridgeError(ev));
        }).catch(reject);
      }),
  };
}

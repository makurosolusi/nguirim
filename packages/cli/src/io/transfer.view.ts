import type { TransferEvent } from "../transport/transport.env.ts";
import { createProgress, type ProgressView } from "./progress.view.ts";
import type { Runtime } from "./runtime.types.ts";

export interface TransferView {
  onEvent(e: TransferEvent): void;
  progress: ProgressView;
  /** Transport the data went over, once known. */
  via(): "lan" | "ws" | "http" | undefined;
  /** Prints an informational line to stderr unless --quiet. */
  info(line: string): void;
}

/** Feeds transport events into a progress line on stderr (TTY only, never with --quiet). */
export function createTransferView(rt: Runtime, quiet: boolean): TransferView {
  const progress = createProgress(rt.err.isTTY && !quiet, (s) => rt.err.write(s));
  let via: "lan" | "ws" | "http" | undefined;
  return {
    progress,
    via: () => via,
    info: (line) => {
      if (!quiet) rt.err.write(`${line}\n`);
    },
    onEvent(e) {
      if (e.type === "transport") via = e.via;
      else if (e.type === "progress") progress.update(e.bytes, e.total);
    },
  };
}

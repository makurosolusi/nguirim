/** Wire types of the desktop bridge (`nguirim-cli bridge`): one JSON object per line. See docs/bridge-protocol.md. */

import type { TransferErrorCode } from "../transport/transfer.error.ts";
import type { OfferInfo } from "./offer.check.ts";
import type { TransferEvent } from "./progress.stream.ts";

/** Protocol version sent in `ready`; the UI refuses any other value. */
export const BRIDGE_PROTOCOL_VERSION = 1;

/** One planned file or folder with its size. */
export type PlanItem = {
  path: string;
  name: string;
  kind: "file" | "dir";
  bytes: number;
  fileCount: number;
};

/** Commands the host writes to the bridge's stdin. */
export type BridgeCommand =
  | { t: "send"; paths: string[]; offline: boolean }
  | { t: "send"; text: string; offline: boolean }
  | { t: "receive"; code: string; dest: string; offline: boolean }
  | { t: "accept" }
  | { t: "decline" }
  | { t: "cancel" }
  | { t: "plan"; paths: string[] }
  | { t: "probe" };

/** Error code on the bridge: core/CLI codes plus `BAD_COMMAND` for protocol misuse. */
export type BridgeErrorCode = TransferErrorCode | "BAD_COMMAND";

/** Events the bridge writes to stdout. */
export type BridgeEvent =
  | { t: "ready"; v: number; version: string }
  | { t: "plan"; items: PlanItem[]; bytes: number; fileCount: number }
  | { t: "code"; code: string; offline: boolean }
  | { t: "event"; e: TransferEvent }
  | { t: "offer"; offer: OfferInfo }
  | { t: "lan"; status: "unreachable" }
  | { t: "mode"; offline: true }
  | {
      t: "done";
      via?: "lan" | "ws" | "http";
      items?: string[];
      text?: string;
      declined?: true;
      cancelled?: true;
    }
  | {
      t: "probe";
      multicast: "ok" | "blocked" | "error";
      listen: "ok" | "error";
      detail?: string;
    }
  | { t: "error"; code: BridgeErrorCode; message: string; fatal: boolean };

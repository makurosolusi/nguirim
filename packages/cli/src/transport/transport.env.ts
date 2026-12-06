/** The CLI's transport environment and the transfer API bound to it. */

import {
  startReceive as coreStartReceive,
  startSend as coreStartSend,
  type ReceiveOptions,
  type ReceiveSession,
  type SendOptions,
  type SendSession,
  type TransportEnv,
  type Via,
} from "@nguirim/core";
import { dialLan, lanReceive, lanSend, listenLan } from "./lan.service.ts";

export {
  type OfferInfo,
  type ReceiveSession,
  type SendSession,
  senderTimeouts,
  type TransferEvent,
} from "@nguirim/core";

/** NGUIRIM_TRANSPORT=lan|ws|http forces one transport (tests, debugging); "relay" skips LAN. */
function forcedTransport(): Via | "relay" | null {
  const v = process.env.NGUIRIM_TRANSPORT;
  return v === "lan" || v === "ws" || v === "http" || v === "relay" ? v : null;
}

/** LAN over node sockets, NGUIRIM_TRANSPORT, and WebSockets authenticated by header. */
export const cliTransportEnv: TransportEnv = {
  lan: { listen: listenLan, dial: dialLan, send: lanSend, receive: lanReceive },
  forcedTransport,
  // The Authorization header (not the subprotocol) keeps new CLIs working against older relays.
  openSocket: (url, token) => new WebSocket(url, { headers: { authorization: `Bearer ${token}` } }),
};

/** Start sending with the CLI environment. */
export const startSend = (opts: Omit<SendOptions, "env">): Promise<SendSession> =>
  coreStartSend({ ...opts, env: cliTransportEnv });

/** Start receiving with the CLI environment. */
export const startReceive = (opts: Omit<ReceiveOptions, "env">): Promise<ReceiveSession> =>
  coreStartReceive({ ...opts, env: cliTransportEnv });

/** The two entry points the commands use; tests inject a fake. */
export interface Transport {
  startSend(opts: Omit<SendOptions, "env">): Promise<SendSession>;
  startReceive(opts: Omit<ReceiveOptions, "env">): Promise<ReceiveSession>;
}

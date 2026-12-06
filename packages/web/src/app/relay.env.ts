// The browser's transport environment: no LAN, WebSocket token in the subprotocol, relay = this origin.
import type { TransportEnv } from "@nguirim/core";
import { WS_BEARER_PREFIX, WS_SUBPROTOCOL } from "@nguirim/shared";

/** Without `lan` the core announces no LAN hints and receives straight over the relay. */
export const webTransportEnv: TransportEnv = {
  // Browsers cannot set an Authorization header on a WebSocket; the relay reads the subprotocol.
  openSocket: (url, token) => new WebSocket(url, [WS_SUBPROTOCOL, `${WS_BEARER_PREFIX}${token}`]),
};

/** The relay serving this page. */
export const relayServer = (): URL => new URL("/", location.href);

/** The share link for `code`: opening it only prefills the code. */
export const shareLink = (code: string): string => `${location.origin}/app/#${code}`;

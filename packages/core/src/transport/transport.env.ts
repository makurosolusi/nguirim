/** What the runtime (CLI or browser) provides to the transfer code. */

import type { TransportMessage } from "@nguirim/shared";

/** A data transport. */
export type Via = TransportMessage["via"];

/** One address the receiver may dial. */
export interface LanHint {
  host: string;
  port: number;
}

/** Opens a WebSocket to `url` authenticated with the room `token` (header or subprotocol). */
export type SocketFactory = (url: URL, token: string) => WebSocket;

/** Direct LAN channel; only runtimes with raw sockets provide one. `S` is their socket type. */
export interface LanCapability<S = unknown> {
  /** Sender: listen; `selected` resolves with the socket the receiver authenticated and picked. */
  listen(kLan: Uint8Array): Promise<{ hints: LanHint[]; selected: Promise<S>; close(): void }>;
  /** Receiver: dial every hint, return the first authenticated socket or null. */
  dial(hints: LanHint[], kLan: Uint8Array, signal: AbortSignal): Promise<S | null>;
  /** Sender: write the wire stream to the selected socket. */
  send(socket: S, wire: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<void>;
  /** Receiver: exactly `total` wire bytes from the selected socket. */
  receive(socket: S, total: number, signal: AbortSignal): ReadableStream<Uint8Array>;
}

/**
 * Runtime services for a transfer. Without `lan` the sender announces no LAN hints and the
 * receiver goes straight to the relay; without `forcedTransport` the order is LAN → WS → HTTP.
 */
export interface TransportEnv {
  openSocket: SocketFactory;
  lan?: LanCapability;
  /** A single transport to use ("relay" = skip LAN), read at each decision; null = normal order. */
  forcedTransport?(): Via | "relay" | null;
}

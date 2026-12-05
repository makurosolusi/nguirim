/**
 * LAN direct channel (PLAN §2.5, amendments 1-2). The sender listens on all interfaces; the
 * receiver dials every hint in parallel. Handshake: S→R Ns; R→S Nr ‖ HMAC(kLan,"r"‖Ns‖Nr);
 * S→R HMAC(kLan,"s"‖Nr‖Ns). R sends 0x01 on the winning socket; S streams raw wire bytes on it.
 */

import { randomBytes } from "node:crypto";
import { connect, createServer, type Server, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { LAN_HANDSHAKE_MS, LAN_PROBE_MS } from "@nguirim/shared";
import { concat, u8 } from "../crypto/bytes.util.ts";
import { lanTagR, lanTagS, verifyLanTagR, verifyLanTagS } from "../crypto/session-keys.service.ts";
import { networkError } from "./transfer.error.ts";

const NONCE_BYTES = 32;
const TAG_BYTES = 32;
const SELECT = 0x01;
const MAX_PENDING_SOCKETS = 32;
/** A data socket with no traffic this long is dead: destroy it (NETWORK, exit 6). */
const LAN_IDLE_MS = 30_000;
const KEEPALIVE_DELAY_MS = 5000;

/** One address the receiver may dial. */
export interface LanHint {
  host: string;
  port: number;
}

/** Reads exact byte counts from a socket with a deadline; leftovers stay for the next read. */
class SocketReader {
  private buf: Uint8Array = new Uint8Array(0);
  private wake: (() => void) | null = null;
  private ended = false;

  private onData = (d: Buffer) => {
    this.buf = this.buf.length ? concat(this.buf, u8(d)) : u8(d);
    this.wake?.();
  };
  private onClose = () => {
    this.ended = true;
    this.wake?.();
  };

  constructor(readonly socket: Socket) {
    socket.on("data", this.onData);
    socket.on("close", this.onClose);
    socket.on("error", () => socket.destroy()); // errors surface to readers as "close"
  }

  /** Stop buffering (the handshake is over); returns bytes read past the handshake. */
  detach(): Uint8Array {
    this.socket.pause(); // no data is lost before the stream reader attaches
    this.socket.off("data", this.onData);
    this.socket.off("close", this.onClose);
    return this.buf;
  }

  async read(n: number, deadline: number): Promise<Uint8Array> {
    while (this.buf.length < n) {
      if (this.ended) throw new Error(`socket closed after ${this.buf.length} of ${n} bytes`);
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`LAN handshake timed out waiting for ${n} bytes`);
      await new Promise<void>((r) => {
        const t = setTimeout(r, left);
        this.wake = () => {
          clearTimeout(t);
          r();
        };
      });
      this.wake = null;
    }
    const out = this.buf.slice(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }
}

/** Non-internal IPv4/IPv6 addresses of this machine plus loopback (same-machine transfers). */
export function localHints(port: number): LanHint[] {
  const hosts = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && !a.internal && !a.address.startsWith("fe80:"))
    .map((a) => (a as { address: string }).address);
  return [...new Set([...hosts, "127.0.0.1"])].map((host) => ({ host, port }));
}

async function listenAny(server: Server): Promise<void> {
  const listen = (host: string) =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen({ port: 0, host }, () => {
        server.off("error", reject);
        resolve();
      });
    });
  // "::" is dual-stack where IPv6 exists; fall back to IPv4 only when it does not.
  await listen("::").catch(() => listen("0.0.0.0"));
}

/**
 * Sender: listen for authenticated receiver connections. `selected` resolves with the socket the
 * receiver selected; the listener and every other socket close at that point.
 */
export async function listenLan(kLan: Uint8Array) {
  const pending = new Set<Socket>();
  let pick: (s: Socket) => void = () => {};
  const selected = new Promise<Socket>((r) => {
    pick = r;
  });
  let done = false;
  const server = createServer((socket) => {
    if (done || pending.size >= MAX_PENDING_SOCKETS) return void socket.destroy();
    pending.add(socket);
    socket.on("close", () => pending.delete(socket));
    void handshakeS(socket, kLan).then((ok) => {
      if (!ok || done) return void socket.destroy();
      done = true;
      pending.delete(socket);
      for (const other of pending) other.destroy();
      server.close();
      pick(socket);
    });
  });
  await listenAny(server);
  const port = (server.address() as { port: number }).port;
  const close = () => {
    done = true;
    server.close();
    for (const s of pending) s.destroy();
  };
  return { hints: localHints(port), selected, close };
}

async function handshakeS(socket: Socket, kLan: Uint8Array): Promise<boolean> {
  const reader = new SocketReader(socket);
  const deadline = Date.now() + LAN_HANDSHAKE_MS;
  try {
    const ns = u8(randomBytes(NONCE_BYTES));
    socket.write(ns);
    const msg = await reader.read(NONCE_BYTES + TAG_BYTES, deadline);
    const nr = msg.subarray(0, NONCE_BYTES);
    if (!verifyLanTagR(kLan, ns, nr, msg.subarray(NONCE_BYTES))) return false;
    socket.write(lanTagS(kLan, nr, ns));
    const select = await reader.read(1, deadline);
    reader.detach();
    return select[0] === SELECT;
  } catch {
    return false; // stranger, timeout or closed: just drop this socket
  }
}

async function handshakeR(
  hint: LanHint,
  kLan: Uint8Array,
  signal: AbortSignal,
): Promise<SocketReader> {
  const socket = connect({ host: hint.host, port: hint.port });
  signal.addEventListener("abort", () => socket.destroy(), { once: true });
  const reader = new SocketReader(socket);
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("connect timed out")), LAN_PROBE_MS);
      socket.once("connect", () => {
        clearTimeout(t);
        resolve();
      });
      socket.once("close", () => {
        clearTimeout(t);
        reject(new Error("connect failed"));
      });
    });
    const deadline = Date.now() + LAN_HANDSHAKE_MS;
    const ns = await reader.read(NONCE_BYTES, deadline);
    const nr = u8(randomBytes(NONCE_BYTES));
    socket.write(concat(nr, lanTagR(kLan, ns, nr)));
    const tag = await reader.read(TAG_BYTES, deadline);
    if (!verifyLanTagS(kLan, nr, ns, tag)) throw new Error("bad sender tag");
    if (reader.detach().length) throw new Error("unexpected bytes before select");
    return reader;
  } catch (err) {
    socket.destroy();
    throw new Error(`LAN ${hint.host}:${hint.port}: ${(err as Error).message}`, { cause: err });
  }
}

/** Receiver: dial all hints, keep the first authenticated socket (selected), or null if none. */
export async function dialLan(
  hints: LanHint[],
  kLan: Uint8Array,
  signal: AbortSignal,
): Promise<Socket | null> {
  if (hints.length === 0) return null;
  const attempts = hints.map((h) => handshakeR(h, kLan, signal));
  let winner: SocketReader | null = null;
  try {
    winner = await Promise.any(attempts);
  } catch {
    winner = null; // AggregateError: no hint answered with the right key
  }
  if (signal.aborted) throw networkError("LAN connect", signal.reason);
  if (!winner) return null;
  winner.socket.write(Uint8Array.of(SELECT));
  for (const a of attempts) {
    void a.then(
      (r) => r !== winner && r.socket.destroy(),
      () => undefined, // already destroyed in handshakeR
    );
  }
  return winner.socket;
}

/** Data-phase socket hygiene: abort and inactivity destroy it; TCP keepalive spots dead peers. */
function guard(socket: Socket, signal: AbortSignal): void {
  signal.addEventListener("abort", () => socket.destroy(), { once: true });
  socket.setKeepAlive(true, KEEPALIVE_DELAY_MS);
  socket.setTimeout(LAN_IDLE_MS, () => socket.destroy());
}

/** Sender: write the wire stream to the selected socket with backpressure; abort or 30 s idle destroys it. */
export async function lanSend(
  socket: Socket,
  wire: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<void> {
  guard(socket, signal);
  const closed = new Promise<never>((_, reject) =>
    socket.once("close", () => reject(networkError("LAN send (connection closed)"))),
  );
  closed.catch(() => undefined); // only observed through the races below
  for await (const chunk of wire) {
    if (!socket.write(chunk)) {
      await Promise.race([new Promise((r) => socket.once("drain", r)), closed]);
    }
  }
  await Promise.race([new Promise<void>((r) => socket.end(r)), closed]);
}

/** Receiver: exactly `total` wire bytes from the selected socket as a stream; abort or 30 s idle destroys it. */
export function lanReceive(
  socket: Socket,
  total: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  guard(socket, signal);
  let got = 0;
  return new ReadableStream<Uint8Array>({
    start(ctl) {
      socket.on("data", (d: Buffer) => {
        got += d.length;
        ctl.enqueue(u8(d));
        if ((ctl.desiredSize ?? 0) <= 0) socket.pause();
        if (got >= total) socket.end();
      });
      socket.once("close", () => {
        if (got < total)
          ctl.error(networkError(`LAN receive (closed at ${got} of ${total} bytes)`));
        else ctl.close();
      });
    },
    pull() {
      socket.resume();
    },
    cancel() {
      socket.destroy();
    },
  });
}

/** HTTP client for the relay: rooms, the mailbox long-poll and the shared request helper. */

import {
  type ErrorCode,
  type MailboxMessage,
  REQUEST_TIMEOUT_MS,
  type SenderReport,
} from "@nguirim/shared";
import type { Mailbox } from "./mailbox.types.ts";
import {
  isErrorCode,
  networkError,
  type Role,
  TransferError,
  transferError,
} from "./transfer.error.ts";

const HTTP_NO_CONTENT = 204;
const MAX_RETRY_AFTER_MS = 30_000;
const POLL_RETRIES = 3;
const POLL_RETRY_MS = 1000;

/** Resolve a relay path ("v1/...") against the server URL, keeping any path prefix. */
export function endpoint(server: URL, path: string): URL {
  const base = server.href.endsWith("/") ? server.href : `${server.href}/`;
  return new URL(path, base);
}

/** Sleep `ms`, rejecting early with a NETWORK error when `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(networkError("wait", signal.reason));
    const onAbort = () => {
      clearTimeout(timer);
      reject(networkError("wait", signal?.reason));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Delay a relay asked for in Retry-After (seconds), capped; 1 s when missing. */
export function retryAfterMs(res: Response): number {
  const s = Number(res.headers.get("retry-after"));
  return Number.isFinite(s) && s > 0 ? Math.min(s * 1000, MAX_RETRY_AFTER_MS) : 1000;
}

/** An HTTP error answer from the relay, mapped to the user-facing error for `role`. */
export async function relayError(res: Response, role: Role, operation: string) {
  const body = (await res.json().catch((cause) => ({ parseError: cause }))) as { error?: unknown };
  const code: ErrorCode | undefined = isErrorCode(body.error) ? body.error : undefined;
  const cause = new Error(`${operation}: HTTP ${res.status} ${String(body.error ?? "")}`);
  return code ? transferError(code, role, cause) : networkError(operation, cause);
}

/** fetch with the 60 s request timeout and the caller's abort signal; network failures → NETWORK. */
export async function relayFetch(
  url: URL,
  init: RequestInit,
  operation: string,
  signal?: AbortSignal,
): Promise<Response> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      // Never cached, and no HTTP-cache lock: two tabs of one browser poll the same mailbox URL.
      cache: "no-store",
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (cause) {
    throw networkError(operation, cause);
  }
}

/** Sender side: create a room. */
export async function createRoom(server: URL, signal?: AbortSignal) {
  const res = await relayFetch(
    endpoint(server, "v1/rooms"),
    { method: "POST" },
    "create room",
    signal,
  );
  if (!res.ok) throw await relayError(res, "send", "create room");
  const body = (await res.json()) as { nameplate: string; token: string };
  return new RoomClient(server, body.nameplate, body.token, "send", signal);
}

/** Receiver side: join the room of `nameplate`. */
export async function joinRoom(server: URL, nameplate: string, signal?: AbortSignal) {
  const url = endpoint(server, `v1/rooms/${encodeURIComponent(nameplate)}/join`);
  const res = await relayFetch(url, { method: "POST" }, "join room", signal);
  if (!res.ok) throw await relayError(res, "receive", "join room");
  const body = (await res.json()) as { token: string };
  return new RoomClient(server, nameplate, body.token, "receive", signal);
}

/**
 * One side of a room. `next()` returns peer mailbox messages in order; a background long-poll
 * runs from the first `next()` until `close()`, which also keeps the room alive (amendment 5).
 */
export class RoomClient implements Mailbox {
  private queue: MailboxMessage[] = [];
  private after = 0;
  private failure: Error | null = null;
  private waiters: (() => void)[] = [];
  private polling = false;
  private stop = new AbortController();
  readonly signal: AbortSignal;

  constructor(
    readonly server: URL,
    readonly nameplate: string,
    readonly token: string,
    readonly role: Role,
    userSignal?: AbortSignal,
  ) {
    this.signal = userSignal ? AbortSignal.any([userSignal, this.stop.signal]) : this.stop.signal;
  }

  /** Authorization header for every authenticated relay call. */
  get auth(): Record<string, string> {
    return { authorization: `Bearer ${this.token}` };
  }

  /** URL of a path under this room, e.g. "mailbox" or "chunks/3". */
  url(sub = ""): URL {
    const np = encodeURIComponent(this.nameplate);
    return endpoint(this.server, `v1/rooms/${np}${sub ? `/${sub}` : ""}`);
  }

  /** Post one plain mailbox message; `detached` ignores the abort signal (last words on cancel). */
  async post(msg: MailboxMessage, detached = false): Promise<void> {
    const signal = detached ? undefined : this.signal;
    const init = { method: "POST", headers: this.auth, body: JSON.stringify(msg) };
    const res = await relayFetch(this.url("mailbox"), init, `mailbox post ${msg.t}`, signal);
    if (!res.ok) throw await relayError(res, this.role, `mailbox post ${msg.t}`);
  }

  /** Next peer message; throws once the poll failed and the queue is drained. */
  async next(): Promise<MailboxMessage> {
    if (!this.polling) {
      this.polling = true;
      void this.poll();
    }
    for (;;) {
      const msg = this.queue.shift();
      if (msg) return msg;
      if (this.failure) throw this.failure;
      await new Promise<void>((r) => {
        this.waiters.push(r);
      });
    }
  }

  /** Stop the long-poll; pending and later `next()` calls fail. */
  close(): void {
    this.stop.abort();
  }

  /**
   * Delete the room; best effort because the relay also expires idle rooms. The sender may attach
   * a stats report; relays that do not know it ignore the body.
   */
  async remove(report?: SenderReport): Promise<boolean> {
    // keepalive: a browser tab closing (pagehide) still sends it; the report is far under 64 KB.
    const init = report
      ? {
          method: "DELETE",
          headers: { ...this.auth, "content-type": "application/json" },
          body: JSON.stringify(report),
          keepalive: true,
        }
      : { method: "DELETE", headers: this.auth, keepalive: true };
    const res = await relayFetch(this.url(), init, "delete room").catch(() => null);
    return res?.ok ?? false;
  }

  private notify(): void {
    for (const w of this.waiters.splice(0)) w();
  }

  private async poll(): Promise<void> {
    let retries = 0;
    while (!this.signal.aborted) {
      try {
        const url = this.url("mailbox");
        url.searchParams.set("after", String(this.after));
        const res = await relayFetch(url, { headers: this.auth }, "mailbox poll", this.signal);
        if (res.status === HTTP_NO_CONTENT) continue;
        if (!res.ok) throw await relayError(res, this.role, "mailbox poll");
        const body = (await res.json()) as { messages?: { i: number; msg: MailboxMessage }[] };
        for (const { i, msg } of body.messages ?? []) {
          if (i <= this.after) continue;
          this.after = i;
          if (typeof msg === "object" && msg !== null && typeof msg.t === "string")
            this.queue.push(msg);
        }
        retries = 0;
        this.notify();
      } catch (err) {
        const transient = err instanceof TransferError && err.code === "NETWORK";
        if (transient && !this.signal.aborted && retries++ < POLL_RETRIES) {
          await sleep(POLL_RETRY_MS, this.signal).catch(() => undefined); // abort ends the loop
          continue;
        }
        this.failure = this.signal.aborted
          ? networkError("mailbox poll (closed)", err)
          : (err as Error);
        break;
      }
    }
    this.failure ??= networkError("mailbox poll (closed)");
    this.notify();
  }
}

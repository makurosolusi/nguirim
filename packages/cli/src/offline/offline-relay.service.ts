/**
 * Relay rendezvous bounded in time, used when offline transfers are on: a relay that accepts the
 * connection but never answers must not hold up the local-network fallback for the full request
 * timeout. Only the rendezvous is bounded; once it returns, the timer can no longer abort.
 */

import {
  type ParsedCode,
  type ReceiveOptions,
  relayReceiveRendezvous,
  relaySendRendezvous,
  type SendOptions,
} from "@nguirim/core";
import { OFFLINE_RELAY_TIMEOUT_MS } from "@nguirim/shared";

async function bounded<T>(
  signal: AbortSignal | undefined,
  ms: number,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const attempt = new AbortController();
  const timer = setTimeout(
    () => attempt.abort(new Error(`relay did not answer within ${ms} ms`)),
    ms,
  );
  try {
    return await run(signal ? AbortSignal.any([signal, attempt.signal]) : attempt.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** `relaySendRendezvous` that fails with NETWORK when the relay takes longer than `ms`. */
export const boundedRelaySend =
  (ms = OFFLINE_RELAY_TIMEOUT_MS) =>
  (opts: SendOptions) =>
    bounded(opts.signal, ms, (signal) => relaySendRendezvous({ ...opts, signal }));

/** `relayReceiveRendezvous` that fails with NETWORK when the relay takes longer than `ms`. */
export const boundedRelayReceive =
  (ms = OFFLINE_RELAY_TIMEOUT_MS) =>
  (code: ParsedCode, opts: ReceiveOptions) =>
    bounded(opts.signal, ms, (signal) => relayReceiveRendezvous(code, { ...opts, signal }));

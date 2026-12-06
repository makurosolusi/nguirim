/** Transfer events and the pass-through stream that reports plaintext progress. */

/** Progress and state changes reported to the UI. */
export type TransferEvent =
  | { type: "waiting" } // sender: code printed, waiting for receiver
  | { type: "connected" } // PAKE confirmed
  | { type: "transport"; via: "lan" | "ws" | "http" }
  | { type: "progress"; bytes: number; total: number }; // plaintext bytes

/** No-op callback. */
export const ignore = () => undefined;

/** Pass-through that reports plaintext progress; `onEnd` runs when the input completed. */
export function progress(total: number, emit: (e: TransferEvent) => void, onEnd = ignore) {
  let bytes = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, ctl) {
      bytes += chunk.length;
      ctl.enqueue(chunk);
      emit({ type: "progress", bytes, total });
    },
    flush: () => onEnd(),
  });
}

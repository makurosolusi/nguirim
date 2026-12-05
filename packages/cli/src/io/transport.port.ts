// Types-only mirror of the transport contract (transport/session.service.ts, owned by T3).
// The CLI codes against this port so it typechecks before the transport branch is merged.

/** Progress and state events emitted while a transfer runs. */
export type TransferEvent =
  | { type: "waiting" }
  | { type: "connected" }
  | { type: "transport"; via: "lan" | "ws" | "http" }
  | { type: "progress"; bytes: number; total: number };

/** What the sender announces to the receiver before any data flows. */
export interface OfferInfo {
  kind: "files" | "text";
  name: string;
  fileCount: number;
  bytes: number;
  /** Display-only content size; `bytes` stays the integrity/stream length. */
  size?: number | undefined;
}

export interface SendSession {
  code: string;
  transfer(offer: OfferInfo, payload: () => ReadableStream<Uint8Array>): Promise<void>;
}

export interface ReceiveSession {
  offer: OfferInfo;
  accept(sink: (plain: ReadableStream<Uint8Array>) => Promise<void>): Promise<void>;
  reject(): Promise<void>;
}

/** The two entry points of transport/session.service.ts. */
export interface Transport {
  startSend(opts: {
    server: URL;
    onEvent?: (e: TransferEvent) => void;
    signal?: AbortSignal;
  }): Promise<SendSession>;
  startReceive(opts: {
    server: URL;
    code: string;
    onEvent?: (e: TransferEvent) => void;
    signal?: AbortSignal;
  }): Promise<ReceiveSession>;
}

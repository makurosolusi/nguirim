import type { Runtime } from "../../src/io/runtime.types.ts";
import type {
  OfferInfo,
  ReceiveSession,
  SendSession,
  Transport,
} from "../../src/transport/transport.env.ts";

export const TEST_CODE = "sapi-kuda-kerbau";

/** In-memory sender/receiver pair implementing the transport contract. */
export function createFakeTransport() {
  const log = {
    receiveCodes: [] as string[],
    rejected: false,
    offer: undefined as OfferInfo | undefined,
  };
  let offerSeen!: (s: { offer: OfferInfo; payload: () => ReadableStream<Uint8Array> }) => void;
  const offered = new Promise<{ offer: OfferInfo; payload: () => ReadableStream<Uint8Array> }>(
    (r) => {
      offerSeen = r;
    },
  );
  let finished!: (ok: boolean) => void;
  const done = new Promise<boolean>((r) => {
    finished = r;
  });

  const transport: Transport = {
    async startSend({ onEvent }) {
      const session: SendSession = {
        code: TEST_CODE,
        async transfer(offer, payload) {
          log.offer = offer;
          onEvent?.({ type: "connected" });
          offerSeen({ offer, payload });
          onEvent?.({ type: "transport", via: "lan" });
          onEvent?.({ type: "progress", bytes: offer.bytes, total: offer.bytes });
          if (!(await done)) throw new Error("receiver declined");
        },
      };
      return session;
    },
    async startReceive({ code, onEvent }) {
      log.receiveCodes.push(code);
      const { offer, payload } = await offered;
      const session: ReceiveSession = {
        offer,
        async accept(sink) {
          onEvent?.({ type: "progress", bytes: 0, total: offer.bytes });
          await sink(payload());
          finished(true);
        },
        async reject() {
          log.rejected = true;
          finished(false);
        },
      };
      return session;
    },
  };
  return { transport, log };
}

export interface Capture {
  out: Uint8Array[];
  err: string[];
}

/** Runtime with captured output and every outside effect stubbed; override per test. */
export function createTestRuntime(
  transport: Transport,
  overrides: Partial<Runtime> = {},
): { rt: Runtime; cap: Capture } {
  const cap: Capture = { out: [], err: [] };
  const rt: Runtime = {
    env: {},
    platform: "linux",
    cwd: process.cwd(),
    out: {
      isTTY: false,
      write: async (c) => {
        cap.out.push(typeof c === "string" ? new TextEncoder().encode(c) : c);
      },
    },
    err: { isTTY: false, write: (t) => void cap.err.push(t) },
    stdin: { isTTY: true, stream: () => new Blob([]).stream() },
    clipboard: {
      read: async () => "",
      write: async () => {},
    },
    ask: async () => true,
    readFile: async () => null,
    loadTransport: async () => transport,
    ...overrides,
  };
  return { rt, cap };
}

/** Decodes captured chunks as one UTF-8 stream. */
export function decodeChunks(chunks: Uint8Array[]): string {
  const d = new TextDecoder();
  return chunks.map((c) => d.decode(c, { stream: true })).join("") + d.decode();
}
export const stdoutText = (cap: Capture) => decodeChunks(cap.out);
export const stderrText = (cap: Capture) => cap.err.join("");

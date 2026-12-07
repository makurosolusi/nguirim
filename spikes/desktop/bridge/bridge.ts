// SPIKE: do not merge into packages/
// JSON-lines bridge over stdio: one command per stdin line, events on stdout (stderr = logs).
//   in : {"t":"send","text":"..."} | {"t":"send","paths":[...]} | {"t":"receive","code":"a-b-c","dest":"/dir"}
//        {"t":"accept"} | {"t":"decline"} | {"t":"cancel"}
//   out: {"t":"code",code} {"t":"event",e} {"t":"offer",offer} {"t":"done",via} {"t":"error",message}
import { createTarStream, planTar } from "../../../packages/cli/src/archive/tar-writer.service.ts";
import { extractTar } from "../../../packages/cli/src/archive/extract.service.ts";
import { startReceive, startSend } from "../../../packages/cli/src/transport/transport.env.ts";

const server = new URL(process.env.NGUIRIM_SERVER ?? "http://127.0.0.1:18080");
const abort = new AbortController();
let answer: ((accept: boolean) => void) | null = null;
let via: string | undefined;

const out = (m: object) => process.stdout.write(`${JSON.stringify(m)}\n`);
const onEvent = (e: { type: string; via?: string }) => {
  if (e.type === "transport") via = e.via;
  out({ t: "event", e });
};

async function send(cmd: { text?: string; paths?: string[] }) {
  let offer: Parameters<Awaited<ReturnType<typeof startSend>>["transfer"]>[0];
  let payload: () => ReadableStream<Uint8Array>;
  if (cmd.text !== undefined) {
    const bytes = new TextEncoder().encode(cmd.text);
    offer = { kind: "text", name: "text", fileCount: 1, bytes: bytes.length };
    payload = () => new Blob([bytes]).stream();
  } else {
    const plan = await planTar(cmd.paths ?? []);
    const size = plan.entries.reduce((n, e) => n + e.size, 0);
    offer = { kind: "files", name: "files", fileCount: plan.entries.filter((e) => e.kind === "file").length, bytes: plan.totalBytes, size };
    payload = () => createTarStream(plan);
  }
  const s = await startSend({ server, onEvent, signal: abort.signal });
  out({ t: "code", code: s.code });
  await s.transfer(offer, payload);
  out({ t: "done", via });
}

async function receive(cmd: { code: string; dest: string }) {
  const s = await startReceive({ server, code: cmd.code, onEvent, signal: abort.signal });
  out({ t: "offer", offer: s.offer });
  const ok = await new Promise<boolean>((r) => (answer = r));
  if (!ok) {
    await s.reject();
    return out({ t: "done", declined: true });
  }
  let text = "";
  let items: string[] = [];
  await s.accept(async (plain) => {
    if (s.offer.kind === "text") text = await new Response(plain).text();
    else ({ items } = await extractTar(plain, cmd.dest, { maxBytes: s.offer.bytes, force: false }));
  });
  out({ t: "done", via, text, items });
}

/** S5 probe: TCP connect + UDP multicast/broadcast send to a LAN host; errors tell if macOS blocked it. */
async function probe(cmd: { host: string; port: number }) {
  const { connect } = await import("node:net");
  const tcp = await new Promise<string>((res) => {
    const sock = connect({ host: cmd.host, port: cmd.port, timeout: 4000 });
    sock.on("connect", () => (sock.destroy(), res("connected")));
    sock.on("timeout", () => (sock.destroy(), res("timeout")));
    sock.on("error", (e: NodeJS.ErrnoException) => res(`error ${e.code}`));
  });
  const u = await Bun.udpSocket({});
  u.setBroadcast(true);
  const sent = (dest: string, port: number) => {
    try {
      return u.send("nguirim-probe", port, dest);
    } catch (e) {
      return `throw ${(e as { code?: string }).code ?? e}`;
    }
  };
  out({ t: "probe", host: cmd.host, tcp, udpMulticast: sent("239.255.77.77", 45678), udpBroadcast: sent(cmd.host.split(".").slice(0, 3).concat("255").join("."), 45678) });
  u.close();
}

async function handle(line: string) {
  const cmd = JSON.parse(line);
  try {
    if (cmd.t === "send") await send(cmd);
    else if (cmd.t === "receive") await receive(cmd);
    else if (cmd.t === "probe") await probe(cmd);
    else if (cmd.t === "accept" || cmd.t === "decline") answer?.(cmd.t === "accept");
    else if (cmd.t === "cancel") abort.abort();
    else out({ t: "error", message: `unknown command ${cmd.t}` });
  } catch (err) {
    out({ t: "error", message: err instanceof Error ? err.message : String(err) });
  }
  if (cmd.t === "send" || cmd.t === "receive") process.exit(0); // one transfer per process
}

async function main() {
  out({ t: "ready", pid: process.pid });
  // Commands run concurrently with later lines (accept arrives while receive awaits).
  for await (const chunk of Bun.stdin.stream().pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
    for (const line of chunk.split("\n")) if (line.trim()) void handle(line);
  }
}
void main();

import { basename, resolve } from "node:path";
import { createTarStream, planTar } from "./archive/tar-writer.service.ts";
import { usageError } from "./io/exit.service.ts";
import { formatBytes, plural, viaLabel } from "./io/format.view.ts";
import type { CommandCtx, CommandFlags } from "./io/runtime.types.ts";
import { type Spool, spoolFromBytes, spoolToTemp } from "./io/stdin.service.ts";
import { createTransferView } from "./io/transfer.view.ts";
import type { OfferInfo } from "./transport/transport.env.ts";

const TEXT_NAME = "text";

interface Source {
  offer: OfferInfo;
  payload(): ReadableStream<Uint8Array>;
  cleanup(): Promise<void>;
}

function textSource(spool: Spool): Source {
  if (spool.size === 0) throw usageError("Nothing to send — the text is empty.");
  return {
    offer: { kind: "text", name: TEXT_NAME, fileCount: 1, bytes: spool.size },
    payload: spool.stream,
    cleanup: spool.cleanup,
  };
}

async function filesSource(paths: string[], cwd: string): Promise<Source> {
  const abs = paths.map((p) => resolve(cwd, p));
  const plan = await planTar(abs);
  const files = plan.entries.filter((e) => e.kind === "file").length;
  const size = plan.entries.reduce((n, e) => n + e.size, 0);
  const name = abs.length === 1 ? basename(abs[0] as string) : `${abs.length} items`;
  return {
    offer: { kind: "files", name, fileCount: files, bytes: plan.totalBytes, size },
    payload: () => createTarStream(plan),
    cleanup: async () => {},
  };
}

/** Decides what to send: clipboard, -t text, paths, or piped stdin (explicit arguments beat stdin). */
async function resolveSource(
  paths: string[],
  flags: CommandFlags,
  ctx: CommandCtx,
): Promise<Source> {
  const encode = (s: string) => spoolFromBytes(new TextEncoder().encode(s));
  if (flags.clipboard) return textSource(encode(await ctx.clipboard.read(ctx.signal)));
  if (flags.text && paths.length > 0) return textSource(encode(paths.join(" ")));
  if (!flags.text && paths.length > 0) return filesSource(paths, ctx.cwd);
  if (ctx.stdin.isTTY)
    throw usageError('Nothing to send — give files, -t "text", -c, or pipe something in.');
  return textSource(await spoolToTemp(ctx.stdin.stream(), ctx.signal));
}

/** `nguirim send`: offers the source, prints the code, waits for the receiver and streams. */
export async function runSend(
  paths: string[],
  flags: CommandFlags,
  ctx: CommandCtx,
): Promise<void> {
  const source = await resolveSource(paths, flags, ctx);
  const view = createTransferView(ctx, flags.quiet);
  try {
    const session = await ctx.transport.startSend({
      server: ctx.server,
      onEvent: view.onEvent,
      signal: ctx.signal,
    });
    // The code is the one thing the user needs, so it prints even with --quiet.
    ctx.err.write(`Code: ${session.code}\nOn the other device run: nguirim ${session.code}\n`);
    await session.transfer(source.offer, source.payload);
    view.progress.finish();
    const { kind, fileCount, bytes, size = bytes } = source.offer;
    const what = kind === "text" ? "text" : plural(fileCount, "file");
    const via = view.via();
    view.info(`Sent ${what} (${formatBytes(size)})${via ? ` via ${viaLabel(via)}` : ""}.`);
  } finally {
    view.progress.finish();
    await source.cleanup();
  }
}

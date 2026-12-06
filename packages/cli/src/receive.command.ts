import { resolve } from "node:path";
import { ErrorCode, parseCode } from "@nguirim/shared";
import { extractTar, hasFreeSpace } from "./archive/extract.service.ts";
import { CliError, stripControl, stripTerminalControl, usageError } from "./io/exit.service.ts";
import { formatBytes } from "./io/format.view.ts";
import type { CommandCtx, CommandFlags } from "./io/runtime.types.ts";
import { createTransferView } from "./io/transfer.view.ts";
import type { OfferInfo, ReceiveSession } from "./transport/transport.env.ts";

/** Writes received text to stdout; on a terminal control characters are stripped. */
async function printText(plain: ReadableStream<Uint8Array>, ctx: CommandCtx): Promise<void> {
  if (!ctx.out.isTTY) {
    for await (const chunk of plain) await ctx.out.write(chunk);
    return;
  }
  const decoder = new TextDecoder();
  let last = "\n";
  for await (const chunk of plain) {
    const text = stripTerminalControl(decoder.decode(chunk, { stream: true }));
    if (text) last = text.slice(-1);
    await ctx.out.write(text);
  }
  const tail = stripTerminalControl(decoder.decode());
  if (tail) last = tail.slice(-1);
  await ctx.out.write(last === "\n" ? tail : `${tail}\n`);
}

async function copyText(
  plain: ReadableStream<Uint8Array>,
  ctx: CommandCtx,
  info: (line: string) => void,
): Promise<void> {
  const text = await new Response(plain).text();
  await ctx.clipboard.write(text, ctx.signal);
  info("Copied to the clipboard.");
}

async function declineAndThrow(session: ReceiveSession, error: CliError): Promise<never> {
  try {
    await session.reject();
  } catch (rejectErr) {
    // Surface the original reason; keep the failed reject() as its cause for NGUIRIM_DEBUG.
    error.cause = rejectErr;
  }
  throw error;
}

/** `nguirim <code>`: pairs, optionally asks, then extracts files or prints/copies text. */
export async function runReceive(
  words: string[],
  flags: CommandFlags,
  ctx: CommandCtx,
): Promise<void> {
  if (words.length === 0) throw usageError("Give the code, like: nguirim sapi-kuda-kerbau");
  const { nameplate, password } = parseCode(words.join(" "));
  const view = createTransferView(ctx, flags.quiet);
  try {
    const session = await ctx.transport.startReceive({
      server: ctx.server,
      code: `${nameplate}-${password}`,
      onEvent: view.onEvent,
      signal: ctx.signal,
    });
    const offer: OfferInfo = session.offer;
    const label = `${stripControl(offer.name)} (${formatBytes(offer.size ?? offer.bytes)})`;
    if (flags.ask) {
      if (!(await ctx.ask(`Receive ${label}? [Y/n] `)))
        await declineAndThrow(
          session,
          new CliError(ErrorCode.REJECTED, "Declined — nothing was received."),
        );
    } else view.info(`Receiving ${label}…`);

    if (offer.kind === "text") {
      await session.accept((plain) =>
        flags.clipboard ? copyText(plain, ctx, view.info) : printText(plain, ctx),
      );
      return;
    }
    const dest = resolve(ctx.cwd, flags.output ?? ".");
    if (!(await hasFreeSpace(dest, offer.bytes)))
      await declineAndThrow(
        session,
        new CliError(
          ErrorCode.TOO_LARGE,
          `Not enough free disk space in ${dest} for ${formatBytes(offer.bytes)} — free some space and try again.`,
        ),
      );
    let items: string[] = [];
    await session.accept(async (plain) => {
      ({ items } = await extractTar(plain, dest, { maxBytes: offer.bytes, force: flags.force }));
    });
    view.progress.finish();
    view.info(items.map((i) => `Saved ${stripControl(i)}`).join("\n"));
  } finally {
    view.progress.finish();
  }
}

// Runs the real relay (packages/server) serving the built dist/ with the real /app/ headers, and the CLI against it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dir, "../../../..");
const SERVER_MAIN = join(repo, "packages/server/src/main.ts");
const CLI_MAIN = join(repo, "packages/cli/src/main.ts");
const START_TIMEOUT_MS = 15_000;

/** A relay subprocess on 127.0.0.1 with a random port and lifted rate limits. */
export interface Relay {
  url: string;
  stop(): Promise<void>;
}

/** Start the relay; the web build must already be in packages/web/dist (it is read at start). */
export async function startRelay(): Promise<Relay> {
  const dir = mkdtempSync(join(tmpdir(), "nguirim-relay-"));
  const proc = Bun.spawn(["bun", SERVER_MAIN], {
    cwd: dir,
    env: {
      ...process.env,
      PORT: "0",
      HOST: "127.0.0.1",
      STATS_FILE: join(dir, "stats.json"),
      RATE_CREATE_PER_MIN: "10000",
      RATE_JOIN_PER_MIN: "10000",
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const stop = async () => {
    proc.kill();
    await proc.exited;
    rmSync(dir, { recursive: true, force: true });
  };
  const reader = proc.stdout.getReader();
  let out = "";
  // The deadline holds even while read() blocks on a relay that prints nothing.
  const timer = setTimeout(() => proc.kill(), START_TIMEOUT_MS);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(value);
      const url = /listening on (http:\/\/\S+)/.exec(out)?.[1];
      if (url) {
        void (async () => {
          while (!(await reader.read()).done); // keep the pipe drained
        })();
        return { url, stop };
      }
    }
  } finally {
    clearTimeout(timer);
  }
  await stop();
  throw new Error(`relay did not start within ${START_TIMEOUT_MS} ms: ${out}`);
}

const clis = new Set<ReturnType<typeof Bun.spawn>>();

/** Kill CLI processes still running (call in afterEach so a failed test leaves none behind). */
export async function killClis(): Promise<void> {
  for (const p of clis) p.kill();
  await Promise.all([...clis].map((p) => p.exited));
  clis.clear();
}

/** Spawn the CLI (`bun packages/cli/src/main.ts …`) in `cwd` against `relay`. */
export function spawnCli(relay: Relay, args: string[], cwd: string) {
  const proc = Bun.spawn(["bun", CLI_MAIN, ...args], {
    cwd,
    env: { ...process.env, NGUIRIM_SERVER: relay.url },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  clis.add(proc);
  void proc.exited.then(() => clis.delete(proc));
  return proc;
}

/** Start `nguirim send …` and resolve with its code once printed; `done` resolves with exit + stderr. */
export async function cliSend(relay: Relay, args: string[], cwd: string) {
  const proc = spawnCli(relay, ["send", ...args], cwd);
  const reader = proc.stderr.getReader();
  let err = "";
  let code: string | undefined;
  while (!code) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`sender exited before printing a code: ${err}`);
    err += new TextDecoder().decode(value);
    code = /Code: (\S+)/.exec(err)?.[1];
  }
  const done = (async () => {
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      err += new TextDecoder().decode(value);
    }
    return { exit: await proc.exited, err };
  })();
  return { code, done, proc };
}

/** Run `nguirim <code>` to completion. */
export async function cliReceive(relay: Relay, args: string[], cwd: string) {
  const proc = spawnCli(relay, args, cwd);
  const [out, err, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { out, err, exit };
}

/** SHA-256 hex of `bytes`. */
export const sha256 = (bytes: Uint8Array | ArrayBuffer) =>
  new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

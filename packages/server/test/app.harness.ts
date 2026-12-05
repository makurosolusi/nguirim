import { createApp } from "../src/app.route.ts";
import { loadConfig, type ServerConfig } from "../src/server.config.ts";

export const LANDING = new Blob(["<h1>landing</h1>"], { type: "text/html" });

export interface CallOptions {
  token?: string;
  body?: string | Uint8Array;
  headers?: Record<string, string>;
}

/** Builds an app with a controllable clock and short long-poll for tests. */
export function makeApp(overrides: Partial<ServerConfig> = {}, peer?: string) {
  const clock = { t: 1_000_000 };
  const config = { ...loadConfig({}), mailboxPollS: 0.1, ...overrides };
  const made = createApp({
    config,
    now: () => clock.t,
    peerIp: () => peer,
    assets: (path) => (path === "index.html" ? LANDING : undefined),
  });
  const call = (method: string, path: string, opts: CallOptions = {}) =>
    made.app.handle(
      new Request(`http://localhost${path}`, {
        method,
        body: opts.body,
        headers: {
          ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
          ...opts.headers,
        },
      }),
    );
  /** Creates a room and joins it; returns nameplate and both tokens. */
  const pair = async () => {
    const created = (await (await call("POST", "/v1/rooms")).json()) as {
      nameplate: string;
      token: string;
    };
    const joined = (await (await call("POST", `/v1/rooms/${created.nameplate}/join`)).json()) as {
      token: string;
    };
    return { np: created.nameplate, s: created.token, r: joined.token };
  };
  return { ...made, clock, config, call, pair };
}

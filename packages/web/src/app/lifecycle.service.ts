// Keep a transfer alive: Wake Lock while it runs, a keepalive DELETE when the tab goes away.

interface Lock {
  release(): Promise<void>;
}
/** The browser pieces used here; injectable for tests. */
export interface LifecycleEnv {
  requestWakeLock?: () => Promise<Lock>;
  isVisible(): boolean;
  onVisibilityChange(fn: () => void): () => void;
  onPageHide(fn: () => void): () => void;
  fetch(url: string, init?: RequestInit): Promise<Response>;
}

/** The real browser environment. */
export function lifecycleEnv(): LifecycleEnv {
  const wakeLock = navigator.wakeLock;
  return {
    requestWakeLock: wakeLock ? () => wakeLock.request("screen") : undefined,
    isVisible: () => document.visibilityState === "visible",
    onVisibilityChange(fn) {
      document.addEventListener("visibilitychange", fn);
      return () => document.removeEventListener("visibilitychange", fn);
    },
    onPageHide(fn) {
      addEventListener("pagehide", fn);
      return () => removeEventListener("pagehide", fn);
    },
    fetch: (url, init) => fetch(url, init),
  };
}

/**
 * Hold a screen Wake Lock until the returned function is called; it is re-requested whenever the
 * tab becomes visible again (the browser drops it in the background). A no-op without Wake Lock.
 */
export function holdWakeLock(env: LifecycleEnv = lifecycleEnv()): () => void {
  if (!env.requestWakeLock) return () => {};
  let lock: Lock | undefined;
  let stopped = false;
  const acquire = async () => {
    if (stopped || lock || !env.isVisible()) return;
    try {
      const got = await env.requestWakeLock?.();
      if (!got) return;
      if (stopped) await got.release();
      else lock = got;
    } catch {
      // Denied (battery saver, permissions policy): the transfer works, the screen may just dim.
    }
  };
  // The browser releases the lock in the background; forget ours so the next visible event asks again.
  const off = env.onVisibilityChange(() => {
    if (!env.isVisible()) lock = undefined;
    else void acquire();
  });
  void acquire();
  return () => {
    stopped = true;
    off();
    void lock?.release();
    lock = undefined;
  };
}

/**
 * On pagehide send a keepalive DELETE to `url` with the room `token`, so an abandoned room closes at
 * once. Returns a function that removes the hook (call it when the transfer finishes).
 */
export function deleteRoomOnLeave(
  url: string,
  token: string,
  env: LifecycleEnv = lifecycleEnv(),
): () => void {
  return env.onPageHide(() => {
    env
      .fetch(url, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
        keepalive: true,
      })
      .catch(() => {
        // The page is already unloading; nobody is left to tell, and the room expires on its own.
      });
  });
}

/** How long a resume check waits for an answer before assuming the room is still there. */
export const RESUME_CHECK_TIMEOUT_MS = 1500;

/**
 * After the tab becomes visible again: ask the relay (a cheap authenticated GET, e.g. the mailbox
 * with `?after=<last seen>`) whether the room is gone (404/410). Slow or failed checks count as alive.
 */
export async function roomIsGone(
  url: string,
  token: string,
  env: Pick<LifecycleEnv, "fetch"> = lifecycleEnv(),
): Promise<boolean> {
  try {
    const res = await env.fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(RESUME_CHECK_TIMEOUT_MS),
    });
    return res.status === 404 || res.status === 410;
  } catch {
    return false; // offline or slow: the core reconnect logic decides, not this check
  }
}

/** The one URL the Trusted Types policy vouches for. */
export const SW_SCRIPT_URL = "/app/sw.js";
/** Scope of the app Service Worker. */
export const SW_SCOPE = "/app/";
/** Name of the only Trusted Types policy the /app/ CSP allows (`trusted-types nguirim-sw`). */
export const SW_POLICY_NAME = "nguirim-sw";

interface TrustedTypesApi {
  createPolicy(
    name: string,
    rules: { createScriptURL(url: string): string },
  ): {
    createScriptURL(url: string): string;
  };
}

/** Pass `url` through the `nguirim-sw` policy (plain string without Trusted Types); throws for any URL but SW_SCRIPT_URL. */
export function swScriptUrl(trustedTypes: TrustedTypesApi | undefined): string {
  const rules = {
    createScriptURL(url: string) {
      if (url !== SW_SCRIPT_URL)
        throw new Error(`Only ${SW_SCRIPT_URL} may be registered as a script.`);
      return url;
    },
  };
  return trustedTypes
    ? trustedTypes.createPolicy(SW_POLICY_NAME, rules).createScriptURL(SW_SCRIPT_URL)
    : rules.createScriptURL(SW_SCRIPT_URL);
}

// The CSP allows the policy to be created once; a second createPolicy would throw.
let swUrl: string | undefined;

/** Register the app Service Worker (scope /app/); safe to call again. */
export function registerAppServiceWorker(): Promise<ServiceWorkerRegistration> {
  swUrl ??= swScriptUrl((globalThis as { trustedTypes?: TrustedTypesApi }).trustedTypes);
  return navigator.serviceWorker.register(swUrl, { scope: SW_SCOPE });
}

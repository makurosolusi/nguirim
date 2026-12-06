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

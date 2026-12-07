/** Offline test helpers: an isolated discovery network on loopback. */

import { OFFLINE_GROUP } from "@nguirim/shared";
import type { OfflineNet } from "../../src/offline/offline-discovery.service.ts";

const PORT_BASE = 40_000;
const PORT_SPAN = 20_000;

/**
 * Discovery on 127.0.0.1 only, on a random port so test files do not hear each other. Multicast
 * on loopback works on macOS (checked 2026-12-07); the real two-machine path is the owner's check.
 */
export function testNet(): OfflineNet {
  const port = PORT_BASE + Math.floor(Math.random() * PORT_SPAN);
  return { port, group: OFFLINE_GROUP, interfaces: () => ["127.0.0.1"] };
}

import { isIP } from "node:net";

const MINUTE_MS = 60_000;
const IPV6_HEXTETS = 8;
const IPV6_PREFIX_HEXTETS = 4; // /64

export type Clock = () => number;

interface Bucket {
  tokens: number;
  at: number;
}

/** Token-bucket limiter keyed by string; capacity and refill rate are both `perMin` per minute. */
export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(private now: Clock) {}

  get size(): number {
    return this.buckets.size;
  }

  /** Consumes one token; returns 0 when allowed, else the seconds to wait. */
  take(key: string, perMin: number): number {
    const t = this.now();
    const bucket = this.buckets.get(key) ?? { tokens: perMin, at: t };
    bucket.tokens = Math.min(perMin, bucket.tokens + ((t - bucket.at) / MINUTE_MS) * perMin);
    bucket.at = t;
    this.buckets.set(key, bucket);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 0;
    }
    return Math.max(1, Math.ceil(((1 - bucket.tokens) / perMin) * 60));
  }

  /** Drops buckets idle for over a minute (they would be full again anyway). */
  sweep(): void {
    const t = this.now();
    for (const [key, bucket] of this.buckets) {
      if (t - bucket.at > MINUTE_MS) this.buckets.delete(key);
    }
  }
}

/** Normalises an IP to its bucket key: IPv4 as is, IPv6 reduced to its /64 prefix. */
export function ipKey(ip: string): string {
  const addr = ip.split("%")[0]?.toLowerCase() ?? ip;
  if (!addr.includes(":")) return addr;
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return mapped[1];
  const [head = "", tail] = addr.split("::");
  const front = head ? head.split(":") : [];
  const back = tail ? tail.split(":") : [];
  const fill =
    tail === undefined
      ? []
      : new Array(Math.max(0, IPV6_HEXTETS - front.length - back.length)).fill("0");
  const hextets = [...front, ...fill, ...back].slice(0, IPV6_PREFIX_HEXTETS);
  return `${hextets.map((h) => Number.parseInt(h || "0", 16).toString(16)).join(":")}::/64`;
}

function isLoopback(ip: string): boolean {
  return ip === "::1" || ip === "127.0.0.1" || ip.startsWith("127.") || ip === "::ffff:127.0.0.1";
}

/** Picks the rate-limit IP: CF-Connecting-IP when the TCP peer is loopback (or trusted), else the peer. */
export function clientIp(request: Request, peer: string | undefined, trustCf: boolean): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf && isIP(cf) !== 0 && (trustCf || peer === undefined || isLoopback(peer))) return cf;
  return peer ?? "unknown";
}

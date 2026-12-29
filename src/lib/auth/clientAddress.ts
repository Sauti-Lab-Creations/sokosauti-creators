// The visitor's address for the sign-in throttle (security week 1, audit CR-S1), as SokoSauti reads it
// for its brand sign-in throttle (ss-studio src/lib/server/shared/requestGuard.ts, mirrored): Cloudflare
// puts the visitor's address in CF-Connecting-IP in front of the Worker; without it, the last
// X-Forwarded-For hop. An IPv4 address is its own bucket, an IPv6 address counts by its /64 (one
// subscriber usually holds a whole /64). The Worker's own egress address, a missing or malformed
// value, all read as "unknown": one shared bucket with the smallest per-address limit, so choosing to
// land there earns nothing. `family` picks the limit (signInThrottle.server.ts: an IPv4 address is
// often shared by many people behind a mobile carrier; an IPv6 /64 is one subscriber).

/** `ip` is canonical; `bucket` is what the throttle counts by; `family` picks its limit. */
export type ClientAddress = { ip: string; bucket: string; family: 4 | 6 };

/** Cloudflare's own address for Worker subrequests, never a visitor's. */
const WORKER_EGRESS_IP = "2a06:98c0:3600::103";

const IPV4_RE = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function expandIPv6(canonical: string): number[] | null {
  const [head, tail, extra] = canonical.split("::");
  if (extra !== undefined) return null;
  const parse = (part: string | undefined) =>
    part ? part.split(":").map((g) => parseInt(g, 16)) : [];
  const a = parse(head);
  const b = parse(tail);
  const missing = 8 - a.length - b.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const groups = [...a, ...Array<number>(Math.max(missing, 0)).fill(0), ...b];
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

export function parseClientAddress(raw: string): ClientAddress | null {
  const value = raw.trim();
  if (IPV4_RE.test(value)) return { ip: value, bucket: value, family: 4 };
  if (!value.includes(":")) return null;
  let canonical: string;
  try {
    canonical = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const groups = expandIPv6(canonical);
  if (!groups) return null;
  // IPv4-mapped (::ffff:a.b.c.d): throttle as the IPv4 address it is.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const hi = groups[6] ?? 0;
    const lo = groups[7] ?? 0;
    const v4 = [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
    return { ip: v4, bucket: v4, family: 4 };
  }
  if (canonical === WORKER_EGRESS_IP) return null;
  const prefix = groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":");
  return { ip: canonical, bucket: `${prefix}::/64`, family: 6 };
}

/** The visitor's address from the request headers, or null (counted as "unknown"). */
export function clientAddress(
  headers: Pick<Headers, "get"> | null | undefined,
): ClientAddress | null {
  if (!headers) return null;
  const cf = headers.get("cf-connecting-ip");
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1);
  const raw = cf?.trim() || forwarded?.trim();
  return raw ? parseClientAddress(raw) : null;
}

// The sign-in throttle (security week 1, audit CR-S1). unifiedSignIn checks the password on the
// server, so Supabase's own per-address limit sees the Worker's address, never the visitor's: without
// this, anyone could guess a creator's password as fast as they liked. Mirrors SokoSauti's brand
// sign-in throttle (brand_auth_attempts, ss-studio src/lib/server/shared/brandLogin.ts):
//
// - Every attempt is written first, as a failure, then the window is counted: parallel requests can't
//   slip past the limit (at most `max` of them ever reach the password check).
// - It is keyed by what was typed (the lower-cased @handle or email) and by the visitor's address, both
//   as keyed hashes (HMAC-SHA256 under a server secret, 128 bits as hex): the table never holds a
//   handle, an email or an address. A handle nobody has is counted exactly like a real one, before any
//   lookup, so the throttle says nothing about which accounts exist.
// - A success marks its row; an attempt that never got a verdict on the password (our outage,
//   SokoSauti's, Supabase's own limit) or that was refused by the throttle is removed so it doesn't
//   count. Wrong passwords and unknown names stay as failures.
// - Limits, each in 15 minutes: 5 failures per identifier; per address, 100 for an IPv4 address and 20
//   for an IPv6 /64 or an address we couldn't read. The per-address limit runs before the password
//   check, so it can refuse a right password: Kenyan mobile carriers put many subscribers behind one
//   IPv4 address, and SokoSauti's 20 would let a few strangers' typos (or one neighbour's guessing)
//   lock everyone on it out (review R3). An IPv6 /64 is one subscriber, so it keeps 20. Unreadable
//   addresses share one bucket at the smallest limit, so landing there earns nothing; the log warns
//   once that bucket is half full (a missing CF-Connecting-IP would put every visitor in it). Rows
//   older than 7 days are purged daily (migration 0027's pg_cron job).
// - Before migration 0027 is applied the table is missing: the throttle steps aside and logs it
//   ("[config] ..."), so the build can be published first. Any other failure refuses the sign-in.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClientAddress } from "@/lib/auth/clientAddress";
import { UserFacingError } from "@/lib/userFacingError";

export type Limit = { max: number; windowMin: number };

export const SIGN_IN_LIMITS = {
  identifier: { max: 5, windowMin: 15 },
  /** One IPv4 address: often many people behind one mobile carrier's address (carrier-grade NAT). */
  ipv4: { max: 100, windowMin: 15 },
  /** One IPv6 /64: usually one subscriber (SokoSauti's per-address limit). */
  ipv6: { max: 20, windowMin: 15 },
  /** Every address we couldn't read, in one bucket: never more than one subscriber gets. */
  unknown: { max: 20, windowMin: 15 },
} satisfies Record<string, Limit>;

/** The per-address limit for a visitor (null: the address couldn't be read). */
export function addressLimit(client: ClientAddress | null): Limit {
  if (!client) return SIGN_IN_LIMITS.unknown;
  return client.family === 4 ? SIGN_IN_LIMITS.ipv4 : SIGN_IN_LIMITS.ipv6;
}

/** What a person reads when the throttle refuses (user-safe; the window is SIGN_IN_LIMITS'). */
export const TOO_MANY_TRIES = "Too many tries. Wait 15 minutes and try again.";

/** What a person reads when the throttle can't be checked (fails closed). */
export const SIGN_IN_DOWN = "Sign-in is temporarily unavailable. Try again in a few minutes.";

/** Stored as ip_hash when the visitor's address can't be read. */
export const UNKNOWN_IP = "unknown";

const TABLE = "sign_in_attempts";

/** The table isn't there yet (PostgREST's "not in the schema cache", or Postgres' own code). */
function tableMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === "PGRST205" || error.code === "42P01");
}

/**
 * Keyed hash of a throttle key. The secret is LOGIN_THROTTLE_KEY when set, else the service-role key
 * (both server-only); changing it only starts the windows afresh. Throws when neither is set.
 */
export async function keyedHash(kind: "ip" | "user", value: string): Promise<string> {
  const secret = process.env["LOGIN_THROTTLE_KEY"] || process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!secret) {
    console.error(
      "[config] sign-in throttle: LOGIN_THROTTLE_KEY or SUPABASE_SERVICE_ROLE_KEY is not set",
    );
    throw new UserFacingError(SIGN_IN_DOWN, "unavailable");
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(`sokosauti-creators/sign-in/v1/${kind}/${value}`),
  );
  return Array.from(new Uint8Array(sig).slice(0, 16))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * The identifier as the throttle keys it: lower case, no spaces around, one leading "@" dropped. A name
 * that isn't an email keeps only [a-z0-9_], as SokoSauti reads a brand username (normalizeBrandUsername),
 * so "a.cme" and "ac-me" share "acme"'s window (attack review ATK-L3: each spelling earned 5 more
 * guesses here). Folding two creator handles together only counts them together, which is safe.
 */
export function throttleSubject(identifier: string): string {
  const typed = identifier.trim().replace(/^@/, "").toLowerCase();
  if (typed.includes("@")) return typed;
  return typed.replace(/[^a-z0-9_]/g, "") || typed;
}

export type SignInAttempt = {
  /** True when this attempt may not check a password; the person reads TOO_MANY_TRIES. */
  locked: boolean;
  /** Which window is full: the typed identifier's, or the visitor's address's (null when not locked). */
  lockedBy: "identifier" | "address" | null;
  /** The password was right: the row stops counting as a failure. */
  succeeded(): Promise<void>;
  /** No verdict on the password (an outage, a refusal by the throttle): the row goes. */
  forget(): Promise<void>;
};

const NO_THROTTLE: SignInAttempt = {
  locked: false,
  lockedBy: null,
  succeeded: async () => {},
  forget: async () => {},
};

/** The other failures in the window (this attempt's own row left out), counted up to `max`. */
async function failuresInWindow(
  admin: SupabaseClient,
  ownId: string,
  column: "subject_hash" | "ip_hash",
  value: string,
  limit: Limit,
  now: number,
): Promise<number> {
  const { data, error } = await admin
    .from(TABLE)
    .select("id")
    .eq(column, value)
    .eq("succeeded", false)
    .gte("created_at", new Date(now - limit.windowMin * 60_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(limit.max + 1);
  if (error) {
    console.error("[sign-in throttle] count failed", error);
    throw new UserFacingError(SIGN_IN_DOWN, "unavailable");
  }
  return ((data ?? []) as { id: string }[]).filter((r) => r.id !== ownId).length;
}

/**
 * Records one sign-in attempt and says whether it may go on. Call it before looking anything up, for
 * every identifier (known or not). `client` is the visitor's address, or null when it can't be read.
 */
export async function startSignInAttempt(
  admin: SupabaseClient,
  identifier: string,
  client: ClientAddress | null,
  now: number = Date.now(),
): Promise<SignInAttempt> {
  const subjectHash = await keyedHash("user", throttleSubject(identifier));
  const ipHash = client ? await keyedHash("ip", client.bucket) : UNKNOWN_IP;

  const { data, error } = await admin
    .from(TABLE)
    .insert({ subject_hash: subjectHash, ip_hash: ipHash, succeeded: false })
    .select("id")
    .single();
  if (tableMissing(error)) {
    console.error(
      "[config] sign_in_attempts is missing: apply drizzle 0027; sign-in is not throttled",
    );
    return NO_THROTTLE;
  }
  const id = (data as { id?: unknown } | null)?.id;
  if (error || typeof id !== "string") {
    console.error("[sign-in throttle] attempt not recorded", error);
    throw new UserFacingError(SIGN_IN_DOWN, "unavailable");
  }

  const settle = async (how: "succeeded" | "forget") => {
    const table = admin.from(TABLE);
    const { error: settleErr } =
      how === "succeeded"
        ? await table.update({ succeeded: true }).eq("id", id)
        : await table.delete().eq("id", id);
    if (settleErr) console.error("[sign-in throttle] attempt not settled", how, settleErr);
  };

  const perAddress = addressLimit(client);
  let lockedBy: SignInAttempt["lockedBy"];
  try {
    const [byIdentifier, byAddress] = await Promise.all([
      failuresInWindow(admin, id, "subject_hash", subjectHash, SIGN_IN_LIMITS.identifier, now),
      failuresInWindow(admin, id, "ip_hash", ipHash, perAddress, now),
    ]);
    lockedBy =
      byIdentifier >= SIGN_IN_LIMITS.identifier.max
        ? "identifier"
        : byAddress >= perAddress.max
          ? "address"
          : null;
    // Every visitor whose address can't be read shares one bucket: say so before it fills.
    if (!client && byAddress + 1 >= perAddress.max / 2) {
      console.warn(
        `[sign-in throttle] ${byAddress + 1} failures from unreadable addresses in ${perAddress.windowMin} minutes (limit ${perAddress.max}): check that requests carry CF-Connecting-IP`,
      );
    }
  } catch (e) {
    await settle("forget");
    throw e;
  }
  const locked = lockedBy !== null;
  // A refused attempt doesn't count, so a locked window frees up on time however often it's tried.
  if (locked) await settle("forget");
  return { locked, lockedBy, succeeded: () => settle("succeeded"), forget: () => settle("forget") };
}

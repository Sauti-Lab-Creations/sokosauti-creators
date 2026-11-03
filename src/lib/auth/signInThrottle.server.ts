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
// - Limits: 5 failures per identifier and 20 per address in 15 minutes (SokoSauti's per-address limit;
//   mobile carriers put many people behind one address). Rows older than 7 days are purged daily
//   (migration 0027's pg_cron job).
// - Before migration 0027 is applied the table is missing: the throttle steps aside and logs it
//   ("[config] ..."), so the build can be published first. Any other failure refuses the sign-in.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClientAddress } from "@/lib/auth/clientAddress";
import { UserFacingError } from "@/lib/userFacingError";

export type Limit = { max: number; windowMin: number };

export const SIGN_IN_LIMITS = {
  identifier: { max: 5, windowMin: 15 },
  ip: { max: 20, windowMin: 15 },
} satisfies Record<string, Limit>;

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

/** The identifier as the throttle keys it: lower case, no spaces around, one leading "@" dropped. */
export function throttleSubject(identifier: string): string {
  return identifier.trim().replace(/^@/, "").toLowerCase();
}

export type SignInAttempt = {
  /** True when this attempt may not check a password; the person reads TOO_MANY_TRIES. */
  locked: boolean;
  /** The password was right: the row stops counting as a failure. */
  succeeded(): Promise<void>;
  /** No verdict on the password (an outage, a refusal by the throttle): the row goes. */
  forget(): Promise<void>;
};

const NO_THROTTLE: SignInAttempt = {
  locked: false,
  succeeded: async () => {},
  forget: async () => {},
};

/** True when `max` other failures already sit in the window (this attempt's own row left out). */
async function overLimit(
  admin: SupabaseClient,
  ownId: string,
  column: "subject_hash" | "ip_hash",
  value: string,
  limit: Limit,
  now: number,
): Promise<boolean> {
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
  return ((data ?? []) as { id: string }[]).filter((r) => r.id !== ownId).length >= limit.max;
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

  let locked: boolean;
  try {
    const [byIdentifier, byAddress] = await Promise.all([
      overLimit(admin, id, "subject_hash", subjectHash, SIGN_IN_LIMITS.identifier, now),
      overLimit(admin, id, "ip_hash", ipHash, SIGN_IN_LIMITS.ip, now),
    ]);
    locked = byIdentifier || byAddress;
  } catch (e) {
    await settle("forget");
    throw e;
  }
  // A refused attempt doesn't count, so a locked window frees up on time however often it's tried.
  if (locked) await settle("forget");
  return { locked, succeeded: () => settle("succeeded"), forget: () => settle("forget") };
}

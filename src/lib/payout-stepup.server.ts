// Changing or removing a saved payout account needs proof that the creator
// is at the keyboard, not just a signed-in session (money decision, 28 Oct
// 2026): their password, or a one-time code emailed to them (accounts that
// sign in with Google have no password). The creator is emailed after every
// change, and SokoSauti holds payouts to a changed account for 24 hours
// (creator_payout_accounts.payout_hold_until there).
//
// Codes: 6 digits, stored only as a SHA-256 hash with the creator's id,
// valid 10 minutes, 5 tries, one email a minute and 5 an hour
// (payout_step_up_codes, service role only).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { UserFacingError } from "@/lib/userFacingError";

const CODE_TTL_MS = 10 * 60_000;
const MAX_TRIES = 5;
const RESEND_AFTER_MS = 60_000;
const MAX_SENDS_PER_HOUR = 5;

export type StepUpProof = { password?: string | undefined; code?: string | undefined };

/** The change needs (another) password or code; the sentence crosses the server boundary. */
export class StepUpRequired extends UserFacingError {
  constructor(message = "Confirm it's you to change your payout account.") {
    super(message, "step_up_required");
  }
}

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const codeHash = (userId: string, code: string) => sha256(`payout-step-up:${userId}:${code}`);

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** True when `password` is the creator's own. The check's session is signed out at once. */
export async function passwordMatches(userId: string, password: string): Promise<boolean> {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key || !password) return false;
  const db = await admin();
  const { data: u } = await db.auth.admin.getUserById(userId);
  const email = u?.user?.email;
  if (!email) return false;

  // Counted in the sign-in throttle like the sign-in page (security week 1): the account's email
  // and the visitor's address get the same 5 / 100 tries a quarter-hour, so a stolen session can't
  // guess the password here without limit.
  const { startSignInAttempt, TOO_MANY_TRIES } = await import("@/lib/auth/signInThrottle.server");
  const { clientAddress } = await import("@/lib/auth/clientAddress");
  const { getRequest } = await import("@tanstack/react-start/server");
  const attempt = await startSignInAttempt(
    db as unknown as SupabaseClient,
    email,
    clientAddress(getRequest()?.headers),
  );
  if (attempt.locked) throw new UserFacingError(TOO_MANY_TRIES, "rate_limited");

  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || data.user?.id !== userId) {
    // A wrong password counts; an outage gives no verdict, so it doesn't.
    if (!error || error.status === 400) return false;
    await attempt.forget();
    return false;
  }
  await attempt.succeeded();
  await client.auth.signOut({ scope: "local" }).catch(() => {});
  return true;
}

/** Emails a fresh code to the creator's verified address. */
export async function sendStepUpCode(userId: string, email: string): Promise<void> {
  const db = await admin();
  const now = Date.now();
  const { data: prev } = await db
    .from("payout_step_up_codes" as never)
    .select("sent_at, hour_started_at, sends_this_hour")
    .eq("creator_id", userId)
    .maybeSingle();
  const row = prev as { sent_at: string; hour_started_at: string; sends_this_hour: number } | null;
  if (row && now - Date.parse(row.sent_at) < RESEND_AFTER_MS) {
    throw new UserFacingError("A code was just sent. Wait a minute before asking for another.", "rate_limited");
  }
  const sameHour = row && now - Date.parse(row.hour_started_at) < 3_600_000;
  if (sameHour && row.sends_this_hour >= MAX_SENDS_PER_HOUR) {
    throw new UserFacingError("Too many codes asked for. Try again in an hour.", "rate_limited");
  }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
  const { error } = await db.from("payout_step_up_codes" as never).upsert({
    creator_id: userId,
    code_hash: await codeHash(userId, code),
    expires_at: new Date(now + CODE_TTL_MS).toISOString(),
    attempts: 0,
    sent_at: new Date(now).toISOString(),
    hour_started_at: sameHour ? row!.hour_started_at : new Date(now).toISOString(),
    sends_this_hour: sameHour ? row!.sends_this_hour + 1 : 1,
  } as never);
  if (error) throw new UserFacingError("We couldn't send a code right now. Try again shortly.", "unavailable");
  const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
  const r = await enqueueAppEmail({
    templateName: "payout-code",
    recipientEmail: email,
    idempotencyKey: `payout-code-${userId}-${now}`,
    fromName: "SokoSauti Creators",
    fromLocalPart: "no-reply",
    templateData: { code },
  });
  if (!r.ok) throw new UserFacingError("We couldn't send a code right now. Try again shortly.", "unavailable");
}

/** True once for a valid, unexpired code; every try counts, and a used code is gone. */
export async function codeMatches(userId: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  const db = await admin();
  const { data } = await db
    .from("payout_step_up_codes" as never)
    .select("code_hash, expires_at, attempts")
    .eq("creator_id", userId)
    .maybeSingle();
  const row = data as { code_hash: string; expires_at: string; attempts: number } | null;
  if (!row || Date.parse(row.expires_at) < Date.now() || row.attempts >= MAX_TRIES) return false;
  // The try is counted before the compare, and only from the count read, so
  // parallel guesses can't share one try.
  const { data: counted } = await db
    .from("payout_step_up_codes" as never)
    .update({ attempts: row.attempts + 1 } as never)
    .eq("creator_id", userId)
    .eq("attempts", row.attempts)
    .select("creator_id")
    .maybeSingle();
  if (!counted) return false;
  if (!safeEqual(await codeHash(userId, code), row.code_hash)) return false;
  await db.from("payout_step_up_codes" as never).delete().eq("creator_id", userId);
  return true;
}

/** Throws StepUpRequired unless the proof is the creator's password or a valid code. */
export async function requireStepUp(userId: string, proof: StepUpProof): Promise<void> {
  if (proof.code && (await codeMatches(userId, proof.code.trim()))) return;
  if (proof.password && (await passwordMatches(userId, proof.password))) return;
  throw new StepUpRequired(
    proof.code || proof.password
      ? "That password or code isn't right. Try again, or ask for a new code."
      : undefined,
  );
}

/** Tells the creator their payout account changed. Never throws. */
export async function notifyPayoutChange(
  userId: string,
  email: string | null,
  change: { kind: "changed" | "removed"; account?: string | undefined },
): Promise<void> {
  if (!email) return;
  try {
    const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
    const r = await enqueueAppEmail({
      templateName: "payout-changed",
      recipientEmail: email,
      idempotencyKey: `payout-changed-${userId}-${Date.now()}`,
      fromName: "SokoSauti Creators",
      fromLocalPart: "no-reply",
      templateData: { kind: change.kind, account: change.account },
    });
    if (!r.ok) console.warn("[payout] change email not sent", r.reason);
  } catch {
    console.warn("[payout] change email not sent");
  }
}

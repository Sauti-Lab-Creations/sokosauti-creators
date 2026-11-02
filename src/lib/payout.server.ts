// Payout accounts live on SokoSauti, which creates the Paystack transfer
// recipient. This app never calls Paystack and never holds a Paystack key.
// Never log request bodies here: they can contain full account numbers.
import { signedSokoSautiPost } from "@/lib/sokosauti-sync.server";
import { UserFacingError } from "@/lib/userFacingError";

const PATH = "/api/public/creators/payout";

/** SokoSauti's answer codes, in words (user-safe-errors C15: no supplier is named). */
export const FRIENDLY: Record<string, string> = {
  invalid_body: "Some details are missing or invalid. Please check and try again.",
  creator_not_found: "Your creator account isn't linked on SokoSauti yet. Please contact support.",
  unsupported_type_for_currency: "That payout type isn't available for this country.",
  invalid_account_number: "That account number doesn't look right. Check it and try again.",
  account_not_resolved: "We couldn't find this account. Check the number and bank.",
  account_name_required: "Enter the exact name on the account.",
  recipient_create_failed: "We couldn't verify these details. Check them and try again.",
  providers_unavailable: "We couldn't load the list right now. Try again in a moment.",
  payout_in_progress: "A payout is being sent right now. You can change or remove this account once it finishes.",
  server_error: "Something went wrong on our side. Try again shortly.",
};

/**
 * Why SokoSauti couldn't create the transfer recipient (its `reason`, S75), in words. SokoSauti
 * classifies the payment provider's answer and keeps it in its own log; nothing of that answer is
 * shown here (user-safe-errors C14).
 */
export const RECIPIENT_WORDS: Record<string, string> = {
  invalid_account:
    "We couldn't verify this account. Check the number and the bank or provider, then try again.",
  name_mismatch: "The name doesn't match the account. Enter the exact name on the account.",
  unsupported_bank: "Payouts can't go to this bank or provider yet. Choose another.",
};

export async function callPayout<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await signedSokoSautiPost(PATH, payload, 1);
  } catch {
    throw new UserFacingError(
      "Payouts are temporarily unavailable. Try again shortly.",
      "unavailable",
    );
  }
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    const code = typeof json.error === "string" ? json.error : "";
    console.warn(`[payout] action=${String(payload.action)} status=${res.status} error=${code || "-"}`);
    if (code === "recipient_create_failed") {
      // An older SokoSauti also sends the provider's own `message`: never shown, never logged here.
      const reason = typeof json.reason === "string" ? json.reason : "";
      throw new UserFacingError(
        RECIPIENT_WORDS[reason] ?? FRIENDLY.recipient_create_failed,
        "refused",
      );
    }
    if (res.status === 401 || res.status === 403 || (res.status === 404 && !code)) {
      throw new UserFacingError(
        "Payouts are temporarily unavailable. Try again shortly.",
        "unavailable",
      );
    }
    throw new UserFacingError(FRIENDLY[code] ?? FRIENDLY.server_error, "refused");
  }
  return json as T;
}

// Returns the creator's own verified sign-up email, or null for placeholder accounts.
export async function verifiedCreatorEmail(userId: string): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
  const u = data?.user;
  const email = u?.email?.trim().toLowerCase();
  if (!email || !u?.email_confirmed_at) return null;
  if (email.endsWith("@brand.sokosauti.com")) return null;
  return email;
}

// Sends the creator's email to SokoSauti for Paystack receipts. Never throws.
export async function syncPayoutEmail(userId: string, email: string): Promise<"ok" | "no_account" | "failed"> {
  const waits = [0, 1000, 3000, 9000];
  for (let i = 0; i < waits.length; i++) {
    if (waits[i]) await new Promise((r) => setTimeout(r, waits[i]));
    try {
      const res = await signedSokoSautiPost(PATH, { action: "set_email", creator_external_id: userId, email });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && body.ok) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin.from("payout_email_sync").upsert({ creator_id: userId, email, synced_at: new Date().toISOString() });
        return "ok";
      }
      if (res.status === 404) return "no_account";
      if (res.status !== 502 && res.status < 500) {
        console.warn(`[payout] set_email status=${res.status} error=${body.error ?? "-"}`);
        return "failed";
      }
    } catch { /* retry */ }
  }
  console.warn(`[payout] set_email failed after retries creator=${userId}`);
  return "failed";
}

// Re-syncs only when the email differs from the last one SokoSauti accepted.
export async function ensurePayoutEmailSynced(userId: string, email: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("payout_email_sync").select("email").eq("creator_id", userId).maybeSingle();
  if (data?.email === email) return;
  await syncPayoutEmail(userId, email);
}

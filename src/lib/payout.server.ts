// Payout accounts live on SokoSauti, which creates the Paystack transfer
// recipient. This app never calls Paystack and never holds a Paystack key.
// Never log request bodies here: they can contain full account numbers.
import { signedSokoSautiPost } from "@/lib/sokosauti-sync.server";

const PATH = "/api/public/creators/payout";

const FRIENDLY: Record<string, string> = {
  invalid_body: "Some details are missing or invalid. Please check and try again.",
  creator_not_found: "Your creator account isn't linked on SokoSauti yet. Please contact support.",
  unsupported_type_for_currency: "That payout type isn't available for this country.",
  invalid_account_number: "That account number doesn't look right. Check it and try again.",
  account_not_resolved: "We couldn't find this account. Check the number and bank.",
  account_name_required: "Enter the exact name on the account.",
  recipient_create_failed: "Paystack couldn't verify these details.",
  providers_unavailable: "We couldn't load the list right now. Try again in a moment.",
  payout_in_progress: "A payout is being sent right now. You can change or remove this account once it finishes.",
  server_error: "Something went wrong on our side. Try again shortly.",
};

export async function callPayout<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await signedSokoSautiPost(PATH, payload, 1);
  } catch {
    throw new Error("Payouts are temporarily unavailable. Try again shortly.");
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
    if (code === "recipient_create_failed" && typeof json.message === "string" && json.message) {
      throw new Error(`Paystack couldn't verify these details: ${json.message.slice(0, 200)}`);
    }
    if (res.status === 401 || res.status === 403 || (res.status === 404 && !code)) {
      throw new Error("Payouts are temporarily unavailable. Try again shortly.");
    }
    throw new Error(FRIENDLY[code] ?? FRIENDLY.server_error);
  }
  return json as T;
}

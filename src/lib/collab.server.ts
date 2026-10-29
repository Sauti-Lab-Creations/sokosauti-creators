import type { SupabaseClient } from "@supabase/supabase-js";

import type { Json } from "@/lib/collab.shared";
import { SECRET_NOT_CONFIGURED, signDirectoryBody } from "@/lib/directory-webhook.server";
import { sokosautiBaseUrl } from "@/lib/sokosauti-sync.server";

// The relay, a route of the SokoSauti web app (its worker).
export const WORKER_RELAY_PATH = "/api/public/creators/collab-relay";

type RelayAction =
  | "rate_card.get"
  | "rate_card.upsert"
  | "bookings.list"
  | "booking.update_status"
  | "deliverable.publish";

/** Where the relay is called: the SokoSauti web app's relay route. */
export function relayUrl(): string {
  return `${sokosautiBaseUrl()}${WORKER_RELAY_PATH}`;
}

async function callRelayOnce(
  action: RelayAction,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<Json> {
  // Sign the exact byte string that is sent — stringify once, sign that.
  const body = JSON.stringify({ action, external_id: externalId, ...payload });
  const signature = await signDirectoryBody(body);
  if (!signature) throw new Error(`Directory relay: ${SECRET_NOT_CONFIGURED}`);

  const init: RequestInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SokoSauti-Signature": signature,
      "X-SokoSauti-Timestamp": String(Date.now()),
    },
    body,
  };
  const response = await fetch(relayUrl(), init);
  const text = await response.text();
  let json: Json = null;
  try {
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    const message = json && typeof json === "object" && !Array.isArray(json) && "error" in json
      ? String(json.error)
      : text || `HTTP ${response.status}`;
    const error = new Error(`Relay ${action} failed: ${message}`);
    (error as Error & { retryable?: boolean }).retryable = response.status >= 500 || response.status === 429;
    throw error;
  }
  return json;
}

async function callRelay(
  action: RelayAction,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<Json> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await callRelayOnce(action, externalId, payload);
    } catch (error) {
      lastError = error;
      const retryable =
        (error as Error & { retryable?: boolean }).retryable === true
        || (error instanceof TypeError); // network failure
      if (!retryable || attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}


// Premium while the lifecycle row's plan is Premium: a scheduled move to Free,
// a card renewal in flight and a failed renewal's grace all still count. The
// period settler moves the row to Free when the period really ends.
// Reads the caller's own lifecycle row (owner SELECT under RLS).
async function ensurePremium(supabase: SupabaseClient, userId: string): Promise<void> {
  const { data, error } = await supabase
    .from("premium_subscriptions")
    .select("plan")
    .eq("user_id", userId)
    .eq("environment", "live")
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { plan?: string | null } | null;
  if (row?.plan !== "premium") throw new Error("Premium required");
}

// Funding state pushed by the brand app's lifecycle webhook. Fresher than the
// relay snapshot, so it can both unlock and lock deliverable actions.
async function webhookEscrowStatus(bookingId: string): Promise<string | null> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const code = `SS-${bookingId.slice(0, 8).toUpperCase()}`;
    const { data } = await supabaseAdmin
      .from("collab_escrow_state")
      .select("escrow_status,can_upload_deliverables,booking_id,contract_ref")
      .or(`booking_id.eq.${bookingId},contract_ref.eq.${code}`)
      .limit(1)
      .maybeSingle();
    return data?.escrow_status ?? null;
  } catch {
    return null;
  }
}

/** Whether the creator may deliver for a booking now: funded and not yet refunded or settled. */
export type DeliverableCheck =
  | { ok: true }
  | { ok: false; reason: DeliverableRefusal; message: string };

export type DeliverableRefusal = "unfunded" | "refunded" | "released" | "not_found";

/** The answer for a booking that can't take a deliverable; `status` is the relay's escrow status. */
function refuse(reason: DeliverableRefusal, status?: string): DeliverableCheck {
  const message =
    reason === "refunded"
      ? "This campaign was refunded to the brand. Uploads are closed."
      : reason === "released"
        ? "This campaign is already settled. Uploads are closed."
        : reason === "not_found"
          ? "We couldn't find this booking."
          : !status || status === "awaiting_funding"
            ? "Brands must fund this campaign before you can upload."
            : `Uploads are closed for this campaign (${status}).`;
  return { ok: false, reason, message };
}

/**
 * The funding check behind every deliverable action (assertFunded), as an answer instead of an
 * error: the webhook's pushed escrow state first, then the relay's booking list. Network and relay
 * failures still throw, so the caller can retry them; only a definite "no" is an answer. The
 * create flow asks before it uploads anything for a brand and again before it delivers
 * (checkDeliverable in collab.functions.ts).
 */
export async function checkDeliverableForUser(
  userId: string,
  bookingId: string,
): Promise<DeliverableCheck> {
  const pushed = await webhookEscrowStatus(bookingId);
  if (pushed === "funded") return { ok: true };
  if (pushed === "refunded" || pushed === "released") return refuse(pushed);

  const result = await callRelay("bookings.list", userId, {});
  const bookings = result && typeof result === "object" && !Array.isArray(result)
    ? result.bookings
    : null;
  if (!Array.isArray(bookings)) return { ok: true };

  const row = bookings.find(
    (booking) => booking && typeof booking === "object" && !Array.isArray(booking) && booking.id === bookingId,
  );
  if (!row || typeof row !== "object" || Array.isArray(row)) return refuse("not_found");
  const escrow = row.escrow;
  const nested = escrow && typeof escrow === "object" && !Array.isArray(escrow) ? escrow : null;
  // The relay returns flat escrow_* fields; `row.status` is the booking status.
  const canUpload = nested?.can_upload_deliverables === true || row.can_upload_deliverables === true;
  const fundedFlag = nested?.escrow_funded === true || row.escrow_funded === true;
  if (canUpload || fundedFlag) return { ok: true };
  const rawStatus = nested?.status ?? nested?.escrow_status ?? row.escrow_status;
  const status = typeof rawStatus === "string" ? rawStatus : undefined;
  if (status && status !== "funded") {
    return status === "refunded" || status === "released"
      ? refuse(status)
      : refuse("unfunded", status);
  }
  return { ok: true };
}

async function assertFunded(userId: string, bookingId: string): Promise<void> {
  const check = await checkDeliverableForUser(userId, bookingId);
  if (!check.ok) throw new Error(check.message);
}

export async function getRateCardForUser(userId: string): Promise<Json> {
  return await callRelay("rate_card.get", userId, {});
}


export async function saveRateCardForUser(
  supabase: SupabaseClient,
  userId: string,
  data: Record<string, unknown>,
): Promise<Json> {
  await ensurePremium(supabase, userId);
  // Payout accounts are managed separately through SokoSauti (Paystack Transfers).
  return await callRelay("rate_card.upsert", userId, { ...data, currency: "USD" });
}

export async function listBookingsForUser(userId: string): Promise<Json> {
  return await callRelay("bookings.list", userId, {});
}

export async function updateBookingForUser(
  userId: string,
  data: Record<string, unknown>,
): Promise<Json> {
  return await callRelay("booking.update_status", userId, data);
}

export async function publishDeliverableForUser(
  userId: string,
  data: Record<string, unknown> & { booking_id: string },
): Promise<Json> {
  await assertFunded(userId, data.booking_id);
  return await callRelay("deliverable.publish", userId, data);
}

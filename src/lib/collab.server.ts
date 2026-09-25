import type { SupabaseClient } from "@supabase/supabase-js";

import type { Json } from "@/lib/collab.shared";

const RELAY_URL =
  "https://pezdneoqfuszivmyyewb.supabase.co/functions/v1/marketplace-collab-relay";

type RelayAction =
  | "rate_card.get"
  | "rate_card.upsert"
  | "bookings.list"
  | "booking.update_status"
  | "deliverable.publish"
  | "links.list"
  | "link.submit";

async function hmacHex(secret: string, body: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function callRelayOnce(
  action: RelayAction,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<Json> {
  const secret = process.env.MARKETPLACE_WEBHOOK_SECRET;
  if (!secret) throw new Error("Marketplace relay secret not configured");

  // Sign the exact byte string that is sent — stringify once, sign that.
  const body = JSON.stringify({ action, external_id: externalId, ...payload });
  const signature = await hmacHex(secret, body);
  const response = await fetch(RELAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SokoSauti-Signature": `sha256=${signature}`,
      "X-SokoSauti-Timestamp": String(Date.now()),
    },
    body,
  });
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


async function ensurePremium(supabase: SupabaseClient, userId: string): Promise<void> {
  const { data, error } = await supabase
    .from("premium_grants")
    .select("id")
    .eq("creator_id", userId)
    .eq("is_active", true)
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("Premium required");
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

async function assertFunded(userId: string, bookingId: string): Promise<void> {
  const pushed = await webhookEscrowStatus(bookingId);
  if (pushed === "funded") return;
  if (pushed === "refunded") throw new Error("This campaign was refunded to the brand — uploads are closed.");
  if (pushed === "released") throw new Error("This campaign is already settled — uploads are closed.");

  const result = await callRelay("bookings.list", userId, {});
  const bookings = result && typeof result === "object" && !Array.isArray(result)
    ? result.bookings
    : null;
  if (!Array.isArray(bookings)) return;

  const row = bookings.find(
    (booking) => booking && typeof booking === "object" && !Array.isArray(booking) && booking.id === bookingId,
  );
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error("Booking not found");
  }
  const escrow = row.escrow;
  const nested = escrow && typeof escrow === "object" && !Array.isArray(escrow) ? escrow : null;
  // The relay returns flat escrow_* fields; `row.status` is the booking status.
  const canUpload = nested?.can_upload_deliverables === true || row.can_upload_deliverables === true;
  const fundedFlag = nested?.escrow_funded === true || row.escrow_funded === true;
  if (canUpload || fundedFlag) return;
  const rawStatus = nested?.status ?? nested?.escrow_status ?? row.escrow_status;
  const status = typeof rawStatus === "string" ? rawStatus : undefined;
  if (status && status !== "funded") {

    throw new Error(
      status === "awaiting_funding"
        ? "Brands must fund this campaign on-chain before you can upload."
        : `Uploads are closed for this campaign (${String(status)}).`,
    );
  }
}

// Confirms an M-Pesa / Pochi number with the brand app before the creator saves
// it, so payouts can never be sent to an unverified line.
const PAYOUT_VERIFY_URL = "https://www.sokosauti.com/api/public/creator-payout-verify";

export async function verifyPayoutMsisdn(
  msisdn: string,
): Promise<{
  ok: boolean;
  verified: boolean;
  msisdn: string;
  name: string | null;
  reason: string | null;
}> {
  const secret = process.env.MARKETPLACE_WEBHOOK_SECRET;
  if (!secret) throw new Error("Payout verification is not configured");

  const body = JSON.stringify({ msisdn, pochi_number: msisdn });
  const signature = await hmacHex(secret, body);
  const response = await fetch(PAYOUT_VERIFY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SokoSauti-Signature": `sha256=${signature}`,
      "X-SokoSauti-Timestamp": String(Date.now()),
    },
    body,
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!response.ok) {
    throw new Error(
      typeof json.reason === "string" && json.reason
        ? json.reason
        : `Could not verify that number (HTTP ${response.status})`,
    );
  }
  // Brand app (Daraja B2C Hakikisha) returns registered_name + verified.
  // Older builds returned `name`; accept both.
  const rawName = [json.registered_name, json.name, json.customer_name].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  const name = rawName ? rawName.trim() : null;
  return {
    ok: json.ok === true,
    verified: json.verified === true || (json.verified === undefined && !!name),
    msisdn: typeof json.msisdn === "string" ? json.msisdn : msisdn,
    name,
    reason: typeof json.reason === "string" && json.reason ? json.reason : null,
  };
}

export async function getRateCardForUser(userId: string): Promise<Json> {
  return await callRelay("rate_card.get", userId, {});
}


// The brand app stores payout details on restricted columns
// (mpesa_pochi_number / mpesa_pochi_name / payout_method) behind an
// owner-checked function, so send those names too — a plain write of the
// legacy names is rejected there and silently saves nothing.
function readPayout(json: Json): { number: string | null; name: string | null } {
  if (!json || typeof json !== "object" || Array.isArray(json)) return { number: null, name: null };
  const obj = json as Record<string, Json>;
  const nested = obj.rates && typeof obj.rates === "object" && !Array.isArray(obj.rates)
    ? (obj.rates as Record<string, Json>)
    : obj;
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = nested[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return null;
  };
  return {
    number: pick("mpesa_pochi_number", "mpesa_number"),
    name: pick("mpesa_pochi_name", "mpesa_name"),
  };
}

export async function saveRateCardForUser(
  supabase: SupabaseClient,
  userId: string,
  data: Record<string, unknown>,
): Promise<Json> {
  await ensurePremium(supabase, userId);
  const msisdn = typeof data.mpesa_number === "string" ? data.mpesa_number : null;
  const payoutName = typeof data.mpesa_name === "string" ? data.mpesa_name : null;

  const result = await callRelay("rate_card.upsert", userId, {
    ...data,
    currency: "USD",
    pi_wallet_network: data.pi_wallet_network ?? "testnet",
    mpesa_pochi_number: msisdn,
    mpesa_pochi_name: payoutName,
    payout_method: msisdn ? "mpesa" : data.pi_wallet_address ? "pi" : null,
  });

  // Read the card back so we only ever report success when the number stuck.
  let saved = readPayout(result);
  if (msisdn && saved.number !== msisdn) {
    try {
      saved = readPayout(await callRelay("rate_card.get", userId, {}));
    } catch {
      /* keep the upsert response */
    }
  }
  const payoutSaved = msisdn ? saved.number === msisdn : true;

  return {
    ...(result && typeof result === "object" && !Array.isArray(result) ? result : {}),
    payout_saved: payoutSaved,
    saved_mpesa_number: saved.number,
    saved_mpesa_name: saved.name,
  } as Json;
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
  // A Story deliverable is only complete with the live social post link.
  if (data.content_type === "story") {
    const links = await callRelay("links.list", userId, { booking_id: data.booking_id });
    const rows = links && typeof links === "object" && !Array.isArray(links)
      ? (links as Record<string, Json>).links
      : links;
    const hasStoryLink = Array.isArray(rows)
      && rows.some((r) =>
        !!r && typeof r === "object" && !Array.isArray(r)
        && Array.isArray((r as Record<string, Json>).urls)
        && ((r as Record<string, Json>).urls as Json[]).length > 0,
      );
    if (!hasStoryLink) {
      throw new Error("Add the live post link for this Story under “Post links” before uploading the file.");
    }
  }
  return await callRelay("deliverable.publish", userId, data);
}

export async function listLinksForUser(
  userId: string,
  data: Record<string, unknown>,
): Promise<Json> {
  return await callRelay("links.list", userId, data);
}

export async function submitLinkForUser(
  userId: string,
  data: Record<string, unknown> & { booking_id: string },
): Promise<Json> {
  await assertFunded(userId, data.booking_id);
  return await callRelay("link.submit", userId, data);
}
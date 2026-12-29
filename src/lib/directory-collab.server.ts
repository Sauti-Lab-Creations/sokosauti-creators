// Lifecycle push webhook from the SokoSauti brand app. Server-only.
// Served at /api/public/directory-collab.
// Public (no session) — authenticated exclusively by an HMAC-SHA256 signature
// over the raw body using the shared DIRECTORY_WEBHOOK_SECRET; see
// directory-webhook.server.ts.
import { z } from "zod";

import { verifyDirectorySignature } from "@/lib/directory-webhook.server";

const EventName = z.enum([
  "booking.created",
  "booking.accepted",
  "booking.cancelled",
  "escrow.funded",
  "escrow.released",
  "escrow.refund_initiated",
  "escrow.refund_completed",
  "escrow.refunded",
  "deliverable.submitted",
  "deliverable.approved",
  "deliverable.rejected",
  "payout.paid",
  "payout.failed",
  "payout.updated",
  // SokoSauti deleted a brand account: this app removes its copy (see account-deletion.server.ts).
  "brand.deleted",
]);

// The brand app sends a FLAT body; older senders wrap the fields in `payload`.
// Accept both and never 400 a well-signed delivery for envelope shape alone.
const FieldsSchema = z.object({
  booking_id: z.string().min(1).max(200).nullish(),
  campaign_code: z.string().max(120).nullish(),
  campaign_title: z.string().max(200).nullish(),
  contract_ref: z.string().max(120).nullish(),
  influencer_id: z.string().max(200).nullish(),
  escrow_id: z.string().max(200).nullish(),
  escrow_status: z.string().max(60).nullish(),
  booking_status: z.string().max(60).nullish(),
  escrow_funded: z.boolean().nullish(),
  can_upload_deliverables: z.boolean().nullish(),
  creator_state: z.string().max(60).nullish(),
  deliverable_status: z.string().max(60).nullish(),
  payout_status: z.string().max(60).nullish(),
  payout_receipt: z.string().max(120).nullish(),
  reference: z.string().max(160).nullish(),
  amount_minor: z.union([z.number(), z.string()]).nullish(),
  error: z.string().max(400).nullish(),
  payout_amount: z.union([z.number(), z.string()]).nullish(),
  failure_reason: z.string().max(400).nullish(),
  reason: z.string().max(400).nullish(),
  currency: z.string().max(10).nullish(),
  rail: z.string().max(20).nullish(),
  funding_method: z.string().max(40).nullish(),
  payment_method: z.string().max(40).nullish(),
  payout_rail: z.string().max(40).nullish(),
  amount: z.union([z.number(), z.string()]).nullish(),
  amount_usd: z.union([z.number(), z.string()]).nullish(),
  creator_payout_usd: z.union([z.number(), z.string()]).nullish(),
  creator_payout_kes: z.union([z.number(), z.string()]).nullish(),
  funded_at: z.union([z.string(), z.number()]).nullish(),
  brand_name: z.string().max(200).nullish(),
  brand_company: z.string().max(200).nullish(),
  // brand.deleted: the brand's SokoSauti id, the same value as brand_identities.sokosauti_brand_user_id.
  brand_user_id: z.string().min(1).max(200).nullish(),
});

const EventSchema = z.object({ event: EventName, payload: FieldsSchema.nullish() }).passthrough();

const BrandUserIdSchema = z.string().min(1).max(200);

/**
 * brand.deleted's one field, from payload or the flat body (payload wins, as in the merge
 * below). Only this field is validated, so an unrelated bad field cannot drop the event.
 */
function brandUserIdOf(body: Record<string, unknown>): string | null {
  const nested =
    body.payload && typeof body.payload === "object"
      ? (body.payload as Record<string, unknown>).brand_user_id
      : undefined;
  const id = BrandUserIdSchema.safeParse(nested ?? body.brand_user_id);
  return id.success ? id.data : null;
}

/**
 * brand.deleted: removes this app's copy of the brand, then purges the brand's Ad Manager copies
 * (AD-SPEC 4.2: brand_account_deleted; one under a report hold stays for the moderator). The account
 * goes first: SokoSauti sends this once, with two short attempts, and a brand with many copies could
 * use them up before the account is reached, while the copies have a backstop (its hourly
 * assets.known reconcile) and the account has none. Idempotent: a repeat of a delivery that already
 * took effect finds no brand and no copy and answers 200. A missing or invalid brand_user_id answers
 * 400; any other failure answers 500 so SokoSauti retries the delivery.
 */
async function brandDeletedResponse(brandUserId: string | null): Promise<Response> {
  if (!brandUserId) {
    console.warn("[directory-collab] brand.deleted without a valid brand_user_id; nothing removed");
    return Response.json(
      { ok: false, event: "brand.deleted", error: "missing or invalid brand_user_id" },
      { status: 400 },
    );
  }
  try {
    const { removeBrandCopy } = await import("@/lib/account-deletion.server");
    const { purgeBrandCopies } = await import("@/lib/brand-ads.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const status = await removeBrandCopy(supabaseAdmin as never, brandUserId);
    const ads = await purgeBrandCopies(supabaseAdmin as never, brandUserId);
    console.log(
      `[directory-collab] brand.deleted brand=${brandUserId} ${status} ad_copies_purged=${ads.purged} ad_copies_held=${ads.held}`,
    );
    return Response.json({
      ok: true,
      event: "brand.deleted",
      brand_user_id: brandUserId,
      status,
      ad_copies: ads,
    });
  } catch (e) {
    console.error(
      "[directory-collab] brand.deleted failed",
      e instanceof Error ? e.message : "unknown",
    );
    return new Response("brand deletion failed", { status: 500 });
  }
}

/** One signed lifecycle delivery: verify it, store the escrow state, send the creator's emails. */
export async function handleDirectoryCollabRequest(request: Request): Promise<Response> {
  const raw = await request.text();
  const header =
    request.headers.get("x-soko-signature") ?? request.headers.get("x-sokosauti-signature") ?? "";
  const check = await verifyDirectorySignature(raw, header);
  // A missing secret answers like any outage, so a caller can't learn which setting is unset
  // (user-safe-errors R4, C48); the log names it.
  if (check === "unconfigured") {
    console.error("[config] directory-collab: DIRECTORY_WEBHOOK_SECRET is not set");
    return new Response("Unavailable", { status: 503 });
  }
  if (check !== "valid") {
    return new Response("invalid signature", { status: 401 });
  }

  // Replay window: accept deliveries sent within 5 minutes.
  const tsHeader =
    request.headers.get("x-soko-timestamp") ?? request.headers.get("x-sokosauti-timestamp");
  if (tsHeader) {
    const ts = Number(tsHeader);
    const ms = Number.isFinite(ts) ? (ts < 1e12 ? ts * 1000 : ts) : Date.parse(tsHeader);
    if (Number.isFinite(ms) && Math.abs(Date.now() - ms) > 5 * 60_000) {
      return new Response("stale timestamp", { status: 401 });
    }
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ ok: true, skipped: "unparseable body" }, { status: 200 });
  }

  // A brand account is deleted in SokoSauti: remove the creators-app copy. Routed before the
  // full parse below, which fails as a whole on any one bad field. Brand events carry no
  // booking identifier, so the booking path never sees them.
  if (body && typeof body === "object" && (body as { event?: unknown }).event === "brand.deleted") {
    return brandDeletedResponse(brandUserIdOf(body as Record<string, unknown>));
  }

  const parsed = EventSchema.safeParse(body);
  if (!parsed.success) {
    // Signature is valid — ack so the brand app does not retry-loop.
    return Response.json({ ok: true, skipped: "unrecognised event shape" }, { status: 200 });
  }

  const flat = FieldsSchema.safeParse(body);
  const payload = {
    ...(flat.success ? flat.data : {}),
    ...(parsed.data.payload ?? {}),
  };
  const event = parsed.data.event;

  const bookingId = payload.booking_id ?? payload.campaign_code ?? payload.contract_ref;
  if (!bookingId) {
    // Valid signature, nothing addressable — ack so delivery isn't retried.
    return Response.json({ ok: true, event, skipped: "no booking identifier" });
  }

  const now = new Date().toISOString();
  const numeric = (v: unknown): number | null => {
    if (v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  // Scope the row to the creator so RLS hides it from other users.
  // influencer_id is this app's user id (SokoSauti influencers.external_id).
  // Older deliveries carried SokoSauti's own influencers.id, which matches no
  // profile here, so those rows stay unscoped as before.
  const creatorId =
    payload.influencer_id &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.influencer_id)
      ? payload.influencer_id
      : null;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Keep whatever funding state we already hold — booking, deliverable and
  // payout events must never blank out an escrow that is already funded.
  const { data: existing } = await supabaseAdmin
    .from("collab_escrow_state")
    .select("*")
    .eq("booking_id", bookingId)
    .maybeSingle();
  const prev = (existing ?? {}) as Record<string, unknown>;

  // The delivery's currency, else the one its payout is in. The payout is stored
  // only in that currency: escrow pushes carry the USD and KES payouts side by
  // side, and a payout already on the row is kept only while the currency stays.
  const pushedCurrency =
    payload.currency ??
    (payload.creator_payout_usd != null ? "USD" : null) ??
    (payload.creator_payout_kes != null ? "KES" : null);
  const code = pushedCurrency?.trim().toUpperCase();
  const pushedPayout =
    code === "USD"
      ? payload.creator_payout_usd
      : code === "KES"
        ? payload.creator_payout_kes
        : null;
  const prevCode = typeof prev.currency === "string" ? prev.currency.trim().toUpperCase() : null;
  const keptPayout = !code || code === prevCode ? (prev.payout_amount as number | null) : null;

  const row: Record<string, unknown> = {
    booking_id: bookingId,
    escrow_id: payload.escrow_id ?? prev.escrow_id ?? null,
    contract_ref: payload.campaign_code ?? payload.contract_ref ?? prev.contract_ref ?? null,
    campaign_title: payload.campaign_title ?? prev.campaign_title ?? null,
    amount:
      numeric(payload.amount ?? (code === "USD" ? payload.amount_usd : null)) ??
      (prev.amount as number | null) ??
      null,
    currency: pushedCurrency ?? prev.currency ?? null,
    rail: payload.rail ?? payload.funding_method ?? payload.payment_method ?? prev.rail ?? null,
    brand_name: payload.brand_name ?? prev.brand_name ?? null,
    brand_company: payload.brand_company ?? prev.brand_company ?? null,
    booking_status: payload.booking_status ?? prev.booking_status ?? null,
    deliverable_state: payload.deliverable_status ?? prev.deliverable_state ?? null,
    payout_status: payload.payout_status ?? prev.payout_status ?? null,
    payout_receipt: payload.payout_receipt ?? prev.payout_receipt ?? null,
    payout_amount: numeric(payload.payout_amount ?? pushedPayout) ?? keptPayout ?? null,
    payout_failure_reason: prev.payout_failure_reason ?? null,
    raw: body as never,
    updated_at: now,
    funded_at: (prev.funded_at as string | null) ?? null,
    released_at: (prev.released_at as string | null) ?? null,
    refunded_at: (prev.refunded_at as string | null) ?? null,
    escrow_status:
      (prev.escrow_status as string | null) ?? payload.escrow_status ?? "awaiting_funding",
    can_upload_deliverables: prev.can_upload_deliverables === true,
  };

  switch (event) {
    case "booking.created": {
      // A late or repeated create never reopens a booking that has moved on.
      const stored = prev.booking_status as string | null | undefined;
      row.booking_status =
        stored && stored !== "pending" ? stored : (payload.booking_status ?? "pending");
      break;
    }
    case "booking.accepted":
      row.booking_status = payload.booking_status ?? "accepted";
      break;
    case "booking.cancelled":
      row.booking_status = "cancelled";
      row.can_upload_deliverables = false;
      break;
    case "escrow.funded":
      row.escrow_status = "funded";
      row.can_upload_deliverables = payload.can_upload_deliverables ?? true;
      row.funded_at =
        typeof payload.funded_at === "string" && payload.funded_at ? payload.funded_at : now;
      row.booking_status = payload.booking_status ?? "in_progress";
      break;
    case "escrow.released":
      row.escrow_status = "released";
      row.can_upload_deliverables = false;
      row.released_at = now;
      break;
    case "escrow.refund_initiated":
      row.escrow_status = "refund_pending";
      row.can_upload_deliverables = false;
      break;
    case "escrow.refund_completed":
    case "escrow.refunded":
      row.escrow_status = "refunded";
      row.can_upload_deliverables = false;
      row.refunded_at = now;
      break;
    case "deliverable.submitted":
      row.deliverable_state = payload.deliverable_status ?? "submitted";
      break;
    case "deliverable.approved":
      row.deliverable_state = "approved";
      break;
    case "deliverable.rejected":
      row.deliverable_state = payload.deliverable_status ?? "revision_requested";
      break;
    case "payout.paid":
      row.payout_status = "paid";
      row.payout_receipt = payload.payout_receipt ?? payload.reference ?? row.payout_receipt;
      row.payout_failure_reason = null;
      break;
    case "payout.updated": {
      // Idempotent by campaign_code: the latest status simply overwrites the row.
      const allowed = [
        "awaiting_payout_account",
        "processing",
        "paid",
        "failed",
        "reversed",
        "otp_required",
      ];
      if (payload.payout_status && allowed.includes(payload.payout_status))
        row.payout_status = payload.payout_status;
      if (payload.reference) row.payout_receipt = payload.reference;
      const minor = numeric(payload.amount_minor);
      if (minor != null) row.payout_amount = minor / 100;
      if (payload.currency && !row.currency) row.currency = payload.currency;
      row.payout_failure_reason =
        payload.error ?? (row.payout_status === "paid" ? null : row.payout_failure_reason);
      break;
    }
    case "payout.failed":
      row.payout_status = "failed";
      row.payout_failure_reason = payload.failure_reason ?? payload.reason ?? "Payout failed";
      break;
  }

  // Only stamp creator_id when the delivery carries one that exists here —
  // the brand app's influencer_id is not always a local auth user, and a
  // foreign-key violation must never fail an otherwise valid delivery.
  let ownerId: string | null = null;
  if (creatorId) {
    const { data: owner } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("id", creatorId)
      .maybeSingle();
    ownerId = owner?.id ?? null;
  }
  if (ownerId) row.creator_id = ownerId;

  const store = async (payloadRow: Record<string, unknown>) =>
    await supabaseAdmin
      .from("collab_escrow_state")
      .upsert(payloadRow as never, { onConflict: "booking_id" });

  let { error } = await store(row);
  if (error && ownerId) {
    // Retry unscoped rather than losing the funding state entirely.
    const { creator_id: _drop, ...rest } = row;
    ({ error } = await store(rest));
  }

  if (error) {
    // Never 500 a validly signed delivery — that causes an infinite
    // retry loop on the brand side. Ack and log for follow-up.
    console.error("[directory-collab] upsert failed", error);
    return Response.json(
      // A code only: the database's words stay in the log above (C47).
      { ok: true, event, booking_id: bookingId, stored: false, error: "store_failed" },
      { status: 200 },
    );
  }

  console.log(
    `[directory-collab] ${event} booking=${bookingId} ref=${String(row.contract_ref ?? "-")}`,
  );

  // Booked posts follow the booking (AD-SPEC 1.3): paid on release; a refund or a cancellation
  // takes their "Paid partnership" label away. Never fails the delivery (logged).
  const { applyBookingEvent } = await import("@/lib/booked-posts.server");
  await applyBookingEvent(supabaseAdmin as never, String(bookingId), event);

  // New booking request → email the creator once. The claim row in
  // booking_invite_emails is shared with the booking-invites poller: whichever
  // path inserts it sends, the other skips.
  const inviteId = payload.booking_id;
  if (event === "booking.created" && ownerId && inviteId && row.booking_status === "pending") {
    try {
      const [{ data: u, error: userErr }, { data: prof }] = await Promise.all([
        supabaseAdmin.auth.admin.getUserById(ownerId),
        supabaseAdmin
          .from("profiles")
          .select("display_name, disabled")
          .eq("id", ownerId)
          .maybeSingle(),
      ]);
      const to = u?.user?.email;
      const usable = !!to && !to.endsWith(".internal") && !to.includes("@sokosauti.local");
      // A failed lookup leaves the claim to the poller. Like the poller, skip disabled accounts.
      const claimed =
        !userErr &&
        !prof?.disabled &&
        !(
          await supabaseAdmin
            .from("booking_invite_emails")
            .insert({ booking_id: inviteId, creator_id: ownerId })
        ).error;
      if (claimed && usable) {
        const amt =
          row.amount != null
            ? `${row.currency ?? ""} ${Number(row.amount).toLocaleString()}`.trim()
            : undefined;
        const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
        const r = await enqueueAppEmail({
          templateName: "booking-request",
          recipientEmail: to,
          idempotencyKey: `booking-request-${inviteId}`,
          fromName: "SokoSauti Bookings",
          fromLocalPart: "bookings",
          templateData: {
            name: prof?.display_name ?? undefined,
            brandName: (row.brand_company as string) || (row.brand_name as string) || undefined,
            campaignTitle: (row.campaign_title as string) || undefined,
            amount: amt,
            link: "https://creators.sokosauti.com/collaborations",
          },
        });
        if (!r.ok) console.warn("[directory-collab] booking email not sent", r.reason);
      }
    } catch (e) {
      console.error("[directory-collab] booking email failed", e);
    }
  }
  // Payout receipt — once per campaign. Claim receipt_sent_at atomically so
  // resent payout.updated deliveries never send a second email.
  const receiptOwner = ownerId ?? (prev.creator_id as string | null) ?? null;
  if (
    (event === "payout.updated" || event === "payout.paid") &&
    row.payout_status === "paid" &&
    receiptOwner
  ) {
    try {
      const { data: claimed } = await supabaseAdmin
        .from("collab_escrow_state")
        .update({ receipt_sent_at: now } as never)
        .eq("booking_id", bookingId)
        .is("receipt_sent_at", null)
        .select("booking_id");
      if (claimed && claimed.length > 0) {
        const release = () =>
          supabaseAdmin
            .from("collab_escrow_state")
            .update({ receipt_sent_at: null } as never)
            .eq("booking_id", bookingId);
        const [{ data: u }, { data: prof }] = await Promise.all([
          supabaseAdmin.auth.admin.getUserById(receiptOwner),
          supabaseAdmin
            .from("profiles")
            .select("display_name")
            .eq("id", receiptOwner)
            .maybeSingle(),
        ]);
        const to = u?.user?.email;
        if (!to || to.endsWith(".internal") || to.includes("@sokosauti.local")) {
          await release();
        } else {
          let accountLabel: string | undefined;
          try {
            const { callPayout } = await import("@/lib/payout.server");
            const res = await callPayout<{
              account?: { type?: string; bank_name?: string; account_last4?: string } | null;
            }>({
              action: "get",
              creator_external_id: receiptOwner,
            });
            const a = res.account;
            if (a) {
              const last4 = String(a.account_last4 ?? "")
                .replace(/\D/g, "")
                .slice(-4);
              const kind =
                a.bank_name || (a.type === "mobile_money" ? "Mobile money" : "Bank account");
              accountLabel = last4 ? `${kind} •••• ${last4}` : kind;
            }
          } catch {
            /* account label optional */
          }
          const code = String(row.contract_ref ?? payload.campaign_code ?? bookingId);
          const minor = numeric(payload.amount_minor);
          const amt = minor != null ? minor / 100 : (row.payout_amount as number | null);
          const cur = (payload.currency ?? row.currency ?? "") as string;
          const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
          const r = await enqueueAppEmail({
            templateName: "payout-receipt",
            recipientEmail: to,
            idempotencyKey: `payout-receipt-${code}`,
            fromName: "SokoSauti Creators",
            fromLocalPart: "payouts",
            templateData: {
              name: prof?.display_name ?? undefined,
              campaignCode: code,
              brandName: (row.brand_company as string) || (row.brand_name as string) || undefined,
              amount:
                amt != null
                  ? `${cur} ${amt.toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim()
                  : undefined,
              reference: (row.payout_receipt as string) || `ss-payout-${code}`,
              account: accountLabel,
              paidDate: new Date().toLocaleDateString("en-GB", {
                day: "numeric",
                month: "short",
                year: "numeric",
                timeZone: "Africa/Nairobi",
              }),
            },
          });
          if (!r.ok) {
            console.warn("[directory-collab] payout receipt not sent", r.reason);
            if (r.reason !== "suppressed") await release();
          } else {
            console.log(`[directory-collab] payout receipt queued ref=${code}`);
          }
        }
      }
    } catch (e) {
      console.error(
        "[directory-collab] payout receipt failed",
        e instanceof Error ? e.message : "unknown",
      );
    }
  }

  return Response.json({ ok: true, event, booking_id: bookingId, stored: true });
}

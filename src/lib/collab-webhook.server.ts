// Lifecycle push webhook from the SokoSauti brand app.
// Public routes (no session) — authenticated exclusively by an HMAC-SHA256
// signature over the raw body using the shared MARKETPLACE_WEBHOOK_SECRET.
import { z } from "zod";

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
  amount_pi: z.union([z.number(), z.string()]).nullish(),
  creator_payout_pi: z.union([z.number(), z.string()]).nullish(),
  creator_payout_usd: z.union([z.number(), z.string()]).nullish(),
  creator_payout_kes: z.union([z.number(), z.string()]).nullish(),
  network: z.string().max(40).nullish(),
  token: z.string().max(40).nullish(),
  funded_at: z.union([z.string(), z.number()]).nullish(),
  brand_name: z.string().max(200).nullish(),
  brand_company: z.string().max(200).nullish(),
});


const EventSchema = z
  .object({ event: EventName, payload: FieldsSchema.nullish() })
  .passthrough();


async function hmacHex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verifies and stores one lifecycle event from SokoSauti. Served at
 * /api/public/directory-collab and, while SokoSauti moves over, the old
 * /api/public/marketplace-collab path.
 */
export async function handleCollabWebhook(request: Request): Promise<Response> {
        const secret = process.env["DIRECTORY_WEBHOOK_SECRET"] || process.env["MARKETPLACE_WEBHOOK_SECRET"];
        if (!secret) return new Response("not configured", { status: 503 });

        const raw = await request.text();
        const header =
          request.headers.get("x-soko-signature") ??
          request.headers.get("x-sokosauti-signature") ??
          "";
        const provided = header.replace(/^sha256=/i, "").trim().toLowerCase();
        const expected = await hmacHex(secret, raw);
        if (!provided || !safeEqual(provided, expected)) {
          return new Response("invalid signature", { status: 401 });
        }

        // Replay window: accept deliveries sent within 5 minutes.
        const tsHeader =
          request.headers.get("x-soko-timestamp") ??
          request.headers.get("x-sokosauti-timestamp");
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
        // influencer_id from the brand app is the creator's auth user id.
        const creatorId =
          payload.influencer_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.influencer_id)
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

        const row: Record<string, unknown> = {
          booking_id: bookingId,
          escrow_id: payload.escrow_id ?? prev.escrow_id ?? null,
          contract_ref: payload.campaign_code ?? payload.contract_ref ?? prev.contract_ref ?? null,
          campaign_title: payload.campaign_title ?? prev.campaign_title ?? null,
          amount: numeric(payload.amount ?? payload.amount_pi) ?? (prev.amount as number | null) ?? null,
          currency:
            payload.currency ??
            (payload.creator_payout_usd != null ? "USD" : null) ??
            (payload.creator_payout_kes != null ? "KES" : null) ??
            prev.currency ??
            null,
          rail: payload.rail ?? payload.funding_method ?? payload.payment_method ?? payload.network ?? prev.rail ?? null,
          token: payload.token ?? payload.network ?? prev.token ?? null,
          brand_name: payload.brand_name ?? prev.brand_name ?? null,
          brand_company: payload.brand_company ?? prev.brand_company ?? null,
          booking_status: payload.booking_status ?? prev.booking_status ?? null,
          deliverable_state: payload.deliverable_status ?? prev.deliverable_state ?? null,
          payout_status: payload.payout_status ?? prev.payout_status ?? null,
          payout_receipt: payload.payout_receipt ?? prev.payout_receipt ?? null,
          payout_amount:
            numeric(payload.payout_amount ?? payload.creator_payout_usd ?? payload.creator_payout_kes ?? payload.creator_payout_pi) ??
            (prev.payout_amount as number | null) ??
            null,
          payout_failure_reason: prev.payout_failure_reason ?? null,
          raw: body as never,
          updated_at: now,
          funded_at: (prev.funded_at as string | null) ?? null,
          released_at: (prev.released_at as string | null) ?? null,
          refunded_at: (prev.refunded_at as string | null) ?? null,
          escrow_status: (prev.escrow_status as string | null) ?? payload.escrow_status ?? "awaiting_funding",
          can_upload_deliverables: prev.can_upload_deliverables === true,
        };

        switch (event) {
          case "booking.created":
            row.booking_status = payload.booking_status ?? "pending";
            break;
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
            const allowed = ["awaiting_payout_account", "processing", "paid", "failed", "reversed", "otp_required"];
            if (payload.payout_status && allowed.includes(payload.payout_status)) row.payout_status = payload.payout_status;
            if (payload.reference) row.payout_receipt = payload.reference;
            const minor = numeric(payload.amount_minor);
            if (minor != null) row.payout_amount = minor / 100;
            if (payload.currency && !row.currency) row.currency = payload.currency;
            row.payout_failure_reason = payload.error ?? (row.payout_status === "paid" ? null : row.payout_failure_reason);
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
          console.error("[marketplace-collab] upsert failed", error);
          return Response.json(
            { ok: true, event, booking_id: bookingId, stored: false, error: error.message },
            { status: 200 },
          );
        }

        console.log(`[marketplace-collab] ${event} booking=${bookingId} ref=${String(row.contract_ref ?? "-")}`);

        // New booking request → email the creator (once per booking; queue dedupes by key).
        if (event === "booking.created" && ownerId && !existing) {
          try {
            const [{ data: u }, { data: prof }] = await Promise.all([
              supabaseAdmin.auth.admin.getUserById(ownerId),
              supabaseAdmin.from("profiles").select("display_name").eq("id", ownerId).maybeSingle(),
            ]);
            const to = u?.user?.email;
            if (to && !to.endsWith(".internal") && !to.includes("@sokosauti.local")) {
              const amt = row.amount != null ? `${row.currency ?? ""} ${Number(row.amount).toLocaleString()}`.trim() : undefined;
              const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
              const r = await enqueueAppEmail({
                templateName: "booking-request",
                recipientEmail: to,
                idempotencyKey: `booking-request-${bookingId}`,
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
              if (!r.ok) console.warn("[marketplace-collab] booking email not sent", r.reason);
            }
          } catch (e) {
            console.error("[marketplace-collab] booking email failed", e);
          }
        }
        // Payout receipt — once per campaign. Claim receipt_sent_at atomically so
        // resent payout.updated deliveries never send a second email.
        const receiptOwner = ownerId ?? (prev.creator_id as string | null) ?? null;
        if ((event === "payout.updated" || event === "payout.paid") && row.payout_status === "paid" && receiptOwner) {
          try {
            const { data: claimed } = await supabaseAdmin
              .from("collab_escrow_state")
              .update({ receipt_sent_at: now } as never)
              .eq("booking_id", bookingId)
              .is("receipt_sent_at", null)
              .select("booking_id");
            if (claimed && claimed.length > 0) {
              const release = () =>
                supabaseAdmin.from("collab_escrow_state").update({ receipt_sent_at: null } as never).eq("booking_id", bookingId);
              const [{ data: u }, { data: prof }] = await Promise.all([
                supabaseAdmin.auth.admin.getUserById(receiptOwner),
                supabaseAdmin.from("profiles").select("display_name").eq("id", receiptOwner).maybeSingle(),
              ]);
              const to = u?.user?.email;
              if (!to || to.endsWith(".internal") || to.includes("@sokosauti.local")) {
                await release();
              } else {
                let accountLabel: string | undefined;
                try {
                  const { callPayout } = await import("@/lib/payout.server");
                  const res = await callPayout<{ account?: { type?: string; bank_name?: string; account_last4?: string } | null }>({
                    action: "get", creator_external_id: receiptOwner,
                  });
                  const a = res.account;
                  if (a) {
                    const last4 = String(a.account_last4 ?? "").replace(/\D/g, "").slice(-4);
                    const kind = a.bank_name || (a.type === "mobile_money" ? "Mobile money" : "Bank account");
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
                    amount: amt != null ? `${cur} ${amt.toLocaleString("en-US", { maximumFractionDigits: 2 })}`.trim() : undefined,
                    reference: (row.payout_receipt as string) || `ss-payout-${code}`,
                    account: accountLabel,
                    paidDate: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" }),
                  },
                });
                if (!r.ok) {
                  console.warn("[marketplace-collab] payout receipt not sent", r.reason);
                  if (r.reason !== "suppressed") await release();
                } else {
                  console.log(`[marketplace-collab] payout receipt queued ref=${code}`);
                }
              }
            }
          } catch (e) {
            console.error("[marketplace-collab] payout receipt failed", e instanceof Error ? e.message : "unknown");
          }
        }

        return Response.json({ ok: true, event, booking_id: bookingId, stored: true });

}

// Lifecycle push webhook from the SokoSauti brand app.
// Public route (no session) — authenticated exclusively by an HMAC-SHA256
// signature over the raw body using the shared MARKETPLACE_WEBHOOK_SECRET.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const EventName = z.enum(["escrow.funded", "escrow.released", "escrow.refunded"]);

// The brand app sends a FLAT body; older senders wrap the fields in `payload`.
// Accept both and never 400 a well-signed delivery for envelope shape alone.
const FieldsSchema = z.object({
  booking_id: z.string().min(1).max(200).nullish(),
  campaign_code: z.string().max(120).nullish(),
  contract_ref: z.string().max(120).nullish(),
  influencer_id: z.string().max(200).nullish(),
  escrow_id: z.string().max(200).nullish(),
  escrow_status: z.string().max(60).nullish(),
  escrow_funded: z.boolean().nullish(),
  can_upload_deliverables: z.boolean().nullish(),
  creator_state: z.string().max(60).nullish(),
  amount: z.union([z.number(), z.string()]).nullish(),
  amount_pi: z.union([z.number(), z.string()]).nullish(),
  creator_payout_pi: z.union([z.number(), z.string()]).nullish(),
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

export const Route = createFileRoute("/api/public/marketplace-collab")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["MARKETPLACE_WEBHOOK_SECRET"];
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

        let parsed: z.infer<typeof EventSchema>;
        try {
          parsed = EventSchema.parse(JSON.parse(raw));
        } catch {
          return new Response("bad payload", { status: 400 });
        }

        const { event, payload } = parsed;
        const now = new Date().toISOString();
        const amount =
          payload.amount == null ? null : Number(payload.amount);

        const base = {
          booking_id: payload.booking_id,
          escrow_id: payload.escrow_id ?? null,
          contract_ref: payload.contract_ref ?? null,
          amount: Number.isFinite(amount as number) ? amount : null,
          token: payload.token ?? null,
          brand_name: payload.brand_name ?? null,
          brand_company: payload.brand_company ?? null,
          raw: JSON.parse(raw) as never,
          updated_at: now,
          funded_at: null as string | null,
          released_at: null as string | null,
          refunded_at: null as string | null,
        };

        const row = { ...base, escrow_status: "funded", can_upload_deliverables: false };
        if (event === "escrow.funded") {
          row.escrow_status = "funded";
          row.can_upload_deliverables = true;
          row.funded_at = now;
        } else if (event === "escrow.released") {
          row.escrow_status = "released";
          row.released_at = now;
        } else {
          row.escrow_status = "refunded";
          row.refunded_at = now;
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin
          .from("collab_escrow_state")
          .upsert(row, { onConflict: "booking_id" });

        if (error) {
          console.error("[marketplace-collab] upsert failed", error);
          return new Response("store failed", { status: 500 });
        }

        console.log(`[marketplace-collab] ${event} booking=${payload.booking_id} ref=${payload.contract_ref ?? "-"}`);
        return Response.json({ ok: true, event, booking_id: payload.booking_id });
      },
    },
  },
});

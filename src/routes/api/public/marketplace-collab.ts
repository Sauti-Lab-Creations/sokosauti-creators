// Lifecycle push webhook from the SokoSauti brand app.
// Public route (no session) — authenticated exclusively by an HMAC-SHA256
// signature over the raw body using the shared MARKETPLACE_WEBHOOK_SECRET.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const EventSchema = z.object({
  event: z.enum(["escrow.funded", "escrow.released", "escrow.refunded"]),
  payload: z.object({
    booking_id: z.string().min(1).max(200),
    escrow_id: z.string().max(200).nullish(),
    contract_ref: z.string().max(120).nullish(),
    amount: z.union([z.number(), z.string()]).nullish(),
    token: z.string().max(40).nullish(),
    brand_name: z.string().max(200).nullish(),
    brand_company: z.string().max(200).nullish(),
  }),
  sent_at: z.union([z.string(), z.number()]).nullish(),
});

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

        const row =
          event === "escrow.funded"
            ? { ...base, escrow_status: "funded", can_upload_deliverables: true, funded_at: now, released_at: null, refunded_at: null }
            : event === "escrow.released"
              ? { ...base, escrow_status: "released", can_upload_deliverables: false, released_at: now, refunded_at: null }
              : { ...base, escrow_status: "refunded", can_upload_deliverables: false, refunded_at: now, released_at: null };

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

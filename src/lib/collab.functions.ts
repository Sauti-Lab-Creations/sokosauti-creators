// Server functions that proxy to the SokoSauti brands marketplace collab relay.
// HMAC secret never leaves the server; the browser only ever calls these server fns.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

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

export type Json = string | number | boolean | null | { [k: string]: Json } | Json[];

async function callRelay(
  action: RelayAction,
  externalId: string,
  payload: Record<string, unknown>,
): Promise<Json> {
  const secret = process.env.MARKETPLACE_WEBHOOK_SECRET;
  if (!secret) throw new Error("Marketplace relay secret not configured");
  const body = JSON.stringify({ action, external_id: externalId, ...payload });
  const sig = await hmacHex(secret, body);
  const res = await fetch(RELAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SokoSauti-Signature": `sha256=${sig}`,
      "X-SokoSauti-Timestamp": String(Date.now()),
    },
    body,
  });
  const text = await res.text();
  let json: Json = null;
  try { json = text ? (JSON.parse(text) as Json) : null; } catch { /* keep null */ }
  if (!res.ok) {
    const msg = json && typeof json === "object" && !Array.isArray(json) && "error" in json
      ? String((json as { error?: unknown }).error)
      : text || `HTTP ${res.status}`;
    throw new Error(`Relay ${action} failed: ${msg}`);
  }
  return json;
}

async function ensurePremium(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
): Promise<void> {
  const { data, error } = await supabase
    .from("profiles")
    .select("is_premium")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.is_premium) throw new Error("Premium required");
}

// ---------- Rate card ----------
export const getRateCard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    return await callRelay("rate_card.get", context.userId, {});
  });

const RateCardSchema = z.object({
  photo_rate: z.number().nonnegative().nullable().optional(),
  reel_rate: z.number().nonnegative().nullable().optional(),
  video_rate: z.number().nonnegative().nullable().optional(),
  story_rate: z.number().nonnegative().nullable().optional(),
  post_rate: z.number().nonnegative().nullable().optional(),
  currency: z.enum(["KES", "USD", "NGN", "ZAR", "GHS"]).optional(),
});

export const upsertRateCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RateCardSchema.parse(d))
  .handler(async ({ data, context }) => {
    await ensurePremium(context.supabase, context.userId);
    return await callRelay("rate_card.upsert", context.userId, data);
  });

// ---------- Bookings ----------
export const listBookings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    return await callRelay("bookings.list", context.userId, {});
  });

const StatusSchema = z.object({
  booking_id: z.string().uuid(),
  status: z.enum(["accepted", "declined", "in_progress", "completed"]),
});

export const updateBookingStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => StatusSchema.parse(d))
  .handler(async ({ data, context }) => {
    return await callRelay("booking.update_status", context.userId, data);
  });

// ---------- Deliverables ----------
const PublishSchema = z.object({
  booking_id: z.string().uuid(),
  content_type: z.enum(["video", "reel", "photo", "post", "story"]),
  media_url: z.string().url(),
  caption: z.string().max(2200).optional(),
  thumbnail_url: z.string().url().optional(),
  brand_handle: z.string().optional(),
  creator_handle: z.string().optional(),
  title: z.string().max(140).optional(),
});

export const publishDeliverable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PublishSchema.parse(d))
  .handler(async ({ data, context }) => {
    return await callRelay("deliverable.publish", context.userId, data);
  });

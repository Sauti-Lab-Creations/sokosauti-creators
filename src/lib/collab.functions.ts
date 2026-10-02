import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  LinkSubmitSchema,
  LinksListSchema,
  PayoutVerifySchema,
  PublishSchema,
  RateCardSchema,
  StatusSchema,
} from "@/lib/collab.shared";


export { PI_WALLET_RE, type Json } from "@/lib/collab.shared";

// ---------- Rate card ----------
export const getRateCard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getRateCardForUser } = await import("@/lib/collab.server");
    return await getRateCardForUser(context.userId);
  });

export const upsertRateCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RateCardSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { saveRateCardForUser } = await import("@/lib/collab.server");
    return await saveRateCardForUser(context.supabase, context.userId, data);
  });

// ---------- Availability ----------
const AvailabilitySchema = z.object({ status: z.enum(["available", "busy", "unavailable"]) });

export const getAvailability = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("profiles")
      .select("availability_status")
      .eq("id", context.userId)
      .maybeSingle();
    return { status: (data?.availability_status ?? "available") as "available" | "busy" | "unavailable" };
  });

// Saves locally first (owner-only via RLS), then pushes to SokoSauti.
// The save succeeds even if the sync fails; failures are logged.
export const setAvailability = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => AvailabilitySchema.parse(d))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("profiles")
      .update({ availability_status: data.status })
      .eq("id", context.userId)
      .select("availability_status")
      .single();
    if (error || row?.availability_status !== data.status) throw new Error("Couldn't save your availability");
    // Don't make the creator wait for the retry chain: wait at most ~2.5s for the
    // first result, then return; remaining retries continue in the background.
    let synced = false;
    try {
      const { pushToMarketplace } = await import("@/lib/marketplace.server");
      const push = pushToMarketplace(context.userId, "upserted").catch((e) => {
        console.error("[setAvailability sync]", e);
        return false;
      });
      synced = await Promise.race([push, new Promise<boolean>((r) => setTimeout(() => r(false), 2500))]);
    } catch (e) {
      console.error("[setAvailability sync]", e);
    }
    return { status: data.status, synced };
  });

// ---------- Payout number verification ----------
export const verifyPayoutNumber = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PayoutVerifySchema.parse(d))
  .handler(async ({ data }) => {
    const { verifyPayoutMsisdn } = await import("@/lib/collab.server");
    return await verifyPayoutMsisdn(data.msisdn);
  });

// ---------- Bookings ----------
export const listBookings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listBookingsForUser } = await import("@/lib/collab.server");
    return await listBookingsForUser(context.userId);
  });

export const updateBookingStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => StatusSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { updateBookingForUser } = await import("@/lib/collab.server");
    return await updateBookingForUser(context.userId, data);
  });

export const publishDeliverable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PublishSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { publishDeliverableForUser } = await import("@/lib/collab.server");
    return await publishDeliverableForUser(context.userId, data);
  });

export const listLinks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => LinksListSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { listLinksForUser } = await import("@/lib/collab.server");
    return await listLinksForUser(context.userId, data);
  });

export const submitLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => LinkSubmitSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { submitLinkForUser } = await import("@/lib/collab.server");
    return await submitLinkForUser(context.userId, data);
  });

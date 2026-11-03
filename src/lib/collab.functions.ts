import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PublishSchema, RateCardSchema, StatusSchema } from "@/lib/collab.shared";
import { UserFacingError } from "@/lib/userFacingError";


export { type Json } from "@/lib/collab.shared";

// Every relay failure reaches the page as RELAY_WORDS (relayFailure), never the relay's own text.

// ---------- Rate card ----------
export const getRateCard = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getRateCardForUser, relayFailure } = await import("@/lib/collab.server");
    try {
      return await getRateCardForUser(context.userId);
    } catch (e) {
      throw relayFailure(e);
    }
  });

export const upsertRateCard = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => RateCardSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { saveRateCardForUser, relayFailure } = await import("@/lib/collab.server");
    try {
      return await saveRateCardForUser(context.supabase, context.userId, data);
    } catch (e) {
      throw relayFailure(e);
    }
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

// Saves locally first (owner-only via RLS), then pushes to SokoSauti, only while Premium (as
// updateProfile does): a Free account's push would create an unverified directory row that Soko AI
// and the MCP tools can find. pushToDirectory itself never lists a brand account.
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
    if (error || row?.availability_status !== data.status)
      throw new UserFacingError("Couldn't save your availability", "unavailable");
    // Don't make the creator wait for the retry chain: wait at most ~2.5s for the
    // first result, then return; remaining retries continue in the background.
    let synced = false;
    try {
      const { data: prof } = await context.supabase
        .from("profiles")
        .select("is_premium")
        .eq("id", context.userId)
        .maybeSingle();
      if (!prof?.is_premium) return { status: data.status, synced };
      const { pushToDirectory } = await import("@/lib/directory.server");
      const push = pushToDirectory(context.userId, "upserted").catch((e) => {
        console.error("[setAvailability sync]", e);
        return false;
      });
      synced = await Promise.race([push, new Promise<boolean>((r) => setTimeout(() => r(false), 2500))]);
    } catch (e) {
      console.error("[setAvailability sync]", e);
    }
    return { status: data.status, synced };
  });

// ---------- Bookings ----------
export const listBookings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listBookingsForUser, relayFailure } = await import("@/lib/collab.server");
    try {
      return await listBookingsForUser(context.userId);
    } catch (e) {
      throw relayFailure(e);
    }
  });

export const updateBookingStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => StatusSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { updateBookingForUser, relayFailure } = await import("@/lib/collab.server");
    try {
      return await updateBookingForUser(context.userId, data);
    } catch (e) {
      throw relayFailure(e);
    }
  });

export const publishDeliverable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PublishSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { publishDeliverableForUser, relayFailure } = await import("@/lib/collab.server");
    try {
      return await publishDeliverableForUser(context.userId, data);
    } catch (e) {
      throw relayFailure(e);
    }
  });

// Whether the creator may deliver for this booking now (SokoSauti's deliverable.check). The create
// flow asks before it uploads anything for a brand post, and again before it delivers, so a booked
// post never goes public on a booking that isn't funded or has no slot left for its format. A
// definite no is an answer ({ ok: false, reason, message }); a relay or network failure is an
// error the caller retries.
const CheckDeliverableSchema = z.object({
  bookingId: z.string().uuid(),
  contentType: z.enum(["photo", "reel", "video", "post"]).optional(),
});

export const checkDeliverable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CheckDeliverableSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { checkDeliverableForUser, relayFailure } = await import("@/lib/collab.server");
    try {
      return await checkDeliverableForUser(
        context.userId,
        data.bookingId,
        data.contentType ?? null,
      );
    } catch (e) {
      throw relayFailure(e);
    }
  });

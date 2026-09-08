import { createServerFn } from "@tanstack/react-start";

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

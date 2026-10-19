import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { changePremium, myPremiumBilling, verifyPremiumPayment } from "@/lib/billing.functions";

// Premium checkout, verification and plan changes live in billing.functions.ts
// (the /billing page). The functions below keep tabs opened before that
// release working (or failing politely) for one release; remove them in the
// next one.

const RELOAD = "Please reload the page.";

/** @deprecated Use startPremiumCheckout. The old checkout can't start a lifecycle payment. */
export const createPaystackUpgrade = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => d)
  .handler(async (): Promise<never> => {
    throw new Error(RELOAD);
  });

/** @deprecated Use verifyPremiumPayment. Same old answer shape: { ok, status }. */
export const verifyPaystackUpgrade = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ reference: z.string().min(8).max(120) }).parse(d))
  .handler(async ({ data }) => {
    const result = await verifyPremiumPayment({ data: { reference: data.reference } });
    if (!result.ok)
      return { ok: false as const, status: result.status ?? result.reason ?? "pending" };
    return { ok: true as const, status: "success" };
  });

/**
 * @deprecated Use changePremium. Old "Cancel Premium": only a card
 * subscription Paystack would charge again has anything to cancel (it moves to
 * Free at the period end); every other Premium already ends then, so it is a
 * no-op. Same old answer shape: { ok }.
 */
export const cancelPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // The lifecycle tables are newer than some generated types; read untyped.
    const admin = supabaseAdmin as unknown as SupabaseClient;
    const { data, error } = await admin
      .from("premium_subscriptions")
      .select("plan,auto_renew")
      .eq("user_id", context.userId)
      .eq("environment", "live")
      .maybeSingle();
    if (error) throw new Error(error.message);
    const row = data as { plan?: string | null; auto_renew?: boolean | null } | null;
    if (row?.plan !== "premium" || !row.auto_renew) return { ok: true };
    const result = await changePremium({ data: { action: "schedule_downgrade", plan: "free" } });
    if (!result.ok) throw new Error(`Couldn't cancel your renewal. ${RELOAD}`);
    return { ok: true };
  });

/** @deprecated Use myPremiumBilling. Same old answer shape: { is_premium, grant }. */
export const myPremiumStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { subscription: row } = await myPremiumBilling();
    const end = row?.current_period_end ?? row?.expires_at ?? null;
    const isPremium = row?.plan === "premium" && !!end && new Date(end).getTime() > Date.now();
    // The old page reads cancelled_at as "won't renew": a scheduled move to
    // Free, and any Premium Paystack will not charge again (M-Pesa, bank, Pi,
    // the launch gift), which ends at the period end unless paid again.
    const cancelledAt = !row
      ? null
      : row.cancel_at_period_end || row.pending_plan === "free"
        ? (row.pending_requested_at ?? end)
        : !row.auto_renew
          ? end
          : null;
    return {
      is_premium: isPremium,
      grant:
        row && row.plan === "premium" && end
          ? {
              grant_type:
                row.payment_method === "pi_network"
                  ? "pi"
                  : row.payment_method === "promo"
                    ? "promo_beta50"
                    : "paid",
              expires_at: end,
              cancelled_at: cancelledAt,
              is_active: isPremium,
              granted_at: row.started_at ?? row.current_period_start ?? end,
            }
          : null,
    };
  });

// Honest directory-listing status. Reads the most recent successful push for this user.
// Until DIRECTORY_WEBHOOK_URL (or MARKETPLACE_WEBHOOK_URL) is configured and a sync returns 2xx,
// this returns `pending`.
export const myDirectoryListingStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("directory_sync_log")
      .select("event,status_code,sent_at,response_body")
      .eq("creator_id", context.userId)
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const live =
      !!data &&
      data.event === "upserted" &&
      typeof data.status_code === "number" &&
      data.status_code >= 200 &&
      data.status_code < 300;
    return {
      status: live ? ("listed" as const) : ("pending" as const),
      last_attempt_at: data?.sent_at ?? null,
      last_status_code: data?.status_code ?? null,
    };
  });

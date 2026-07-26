import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Kenyan Paystack accounts charge in KES. Smallest unit = kobo-equivalent (cents).
// KES 2,600 ≈ USD 20 at writing.
const PREMIUM_PRICE_CENTS = 260000; // KES 2,600.00
const PREMIUM_CURRENCY = "KES" as const;
const BETA50_CODE = "betacreator-50";

// NOTE: The Paystack public key is intentionally NOT exposed to the client.
// We use Paystack Inline v2's `resumeTransaction(access_code)` flow — the access code
// is minted server-side with the secret key, so the browser never needs any Paystack key.



export const beta50SlotsRemaining = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase.rpc("beta50_slots_remaining");
    if (error) throw error;
    return { remaining: (data as number) ?? 0 };
  });

// Pi Network sign-ins get a synthetic address that Paystack rejects.
function isRealEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  if (email.endsWith("@pi.sokosauti.local")) return false;
  return z.string().email().safeParse(email).success;
}

export const createPaystackUpgrade = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        promo_code: z.string().trim().max(64).optional().nullable(),
        billing_email: z.string().trim().max(255).optional().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId, claims } = context;

    // Gate: marketplace requires niche/region/city/languages + bio + display_name
    const { data: prof } = await supabase
      .from("profiles")
      .select("display_name,bio,niche,region,city,languages")
      .eq("id", userId)
      .maybeSingle();
    const missing: string[] = [];
    if (!prof?.display_name?.trim()) missing.push("display name");
    if (!prof?.bio?.trim() || prof.bio.trim().length < 30) missing.push("bio (min 30 chars)");
    if (!prof?.niche?.trim()) missing.push("niche");
    if (!prof?.region?.trim()) missing.push("region");
    if (!prof?.city?.trim()) missing.push("city");
    if (!prof?.languages || (prof.languages as string[]).length === 0) missing.push("at least one language");
    if (missing.length > 0) {
      throw new Error(`Complete your marketplace profile before upgrading: ${missing.join(", ")}.`);
    }


    // Promo branch — first 50 free
    if (data.promo_code && data.promo_code.toLowerCase() === BETA50_CODE) {
      const { data: result, error } = await supabase.rpc("claim_beta50_slot", { _user_id: userId });
      if (error) throw new Error(error.message);
      const status = result as string;
      if (status === "granted") {
        // Fire marketplace push (don't block on it)
        try {
          const { pushToMarketplace } = await import("@/lib/marketplace.server");
          await pushToMarketplace(userId, "upserted");
        } catch (e) {
          console.error("[marketplace push failed]", e);
        }
        return { kind: "free" as const, status };
      }
      if (status === "already_premium") throw new Error("You're already on Premium.");
      if (status === "already_claimed") throw new Error("You've already used this promo code.");
      if (status === "exhausted") throw new Error("All 50 free Beta Creator slots are gone. Please pay to upgrade.");
      throw new Error(`Unexpected promo status: ${status}`);
    }

    // Wrong promo code
    if (data.promo_code && data.promo_code.trim().length > 0) {
      throw new Error("Invalid promo code.");
    }

    // Paid branch — resolve a Paystack-usable email.
    const authEmail = (claims?.email as string | undefined) ?? null;
    const supplied = data.billing_email?.trim() || null;
    // billing_email is not readable by the authenticated role; read it server-side only.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: billingRow } = await supabaseAdmin
      .from("profiles")
      .select("billing_email")
      .eq("id", userId)
      .maybeSingle();
    const stored = (billingRow as { billing_email?: string | null } | null)?.billing_email ?? null;

    let email: string | null = null;
    if (isRealEmail(authEmail)) email = authEmail;
    else if (supplied) {
      if (!isRealEmail(supplied)) throw new Error("Enter a valid email address to continue.");
      email = supplied;
    } else if (isRealEmail(stored)) email = stored;

    if (!email) {
      return { kind: "need_email" as const };
    }

    // Persist a supplied billing email on the account for next time.
    if (supplied && supplied !== stored) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin.from("profiles").update({ billing_email: email } as never).eq("id", userId);
    }

    const reference = `ss_premium_${userId.replace(/-/g, "")}_${Date.now()}`;
    const { initializeTransaction } = await import("@/lib/paystack.server");
    const data2 = await initializeTransaction({
      email,
      amount_cents: PREMIUM_PRICE_CENTS,
      currency: PREMIUM_CURRENCY,
      reference,
      metadata: { user_id: userId, purpose: "premium_subscription_1mo" },
    });
    return {
      kind: "paid" as const,
      access_code: data2.access_code,
      reference: data2.reference,
      amount_cents: PREMIUM_PRICE_CENTS,
      currency: PREMIUM_CURRENCY,
      email,
    };
  });

export const verifyPaystackUpgrade = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ reference: z.string().min(8).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    const { verifyTransaction } = await import("@/lib/paystack.server");
    const result = await verifyTransaction(data.reference);
    if (result.status !== "success") {
      return { ok: false as const, status: result.status };
    }
    const metaUserId = (result.metadata as any)?.user_id;
    if (metaUserId !== context.userId) {
      throw new Error("Reference does not belong to the current user.");
    }
    // Service-role grant activation (idempotent on reference)
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("activate_paid_grant", {
      _user_id: context.userId,
      _ref: result.reference,
      _cents: result.amount,
      _currency: result.currency,
    });
    if (error) throw new Error(error.message);
    try {
      const { pushToMarketplace } = await import("@/lib/marketplace.server");
      await pushToMarketplace(context.userId, "upserted");
    } catch (e) {
      console.error("[marketplace push failed]", e);
    }
    return { ok: true as const, status: "success" };
  });

export const cancelPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { error } = await context.supabase.rpc("cancel_premium", { _user_id: context.userId });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const myPremiumStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("premium_grants")
      .select("grant_type,expires_at,cancelled_at,is_active,granted_at")
      .eq("creator_id", context.userId)
      .order("granted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return {
      is_premium: !!data && data.is_active && new Date(data.expires_at) > new Date(),
      grant: data ?? null,
    };
  });

// Honest marketplace-listing status. Reads the most recent successful push for this user.
// Until MARKETPLACE_WEBHOOK_URL is configured and a sync returns 2xx, this returns `pending`.
export const myMarketplaceListingStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("marketplace_sync_log")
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

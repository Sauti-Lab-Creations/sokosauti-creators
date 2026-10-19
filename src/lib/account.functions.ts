import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isPiEmail } from "@/lib/pi-identity";


const handleRe = /^@?[a-zA-Z0-9_.]{1,40}$/;

// Allow relative paths (starting with /) or https URLs from trusted hosts only.
// This prevents attackers from setting external tracking URLs as avatar/cover,
// which would leak viewers' IPs when the image loads in other users' browsers.
const ALLOWED_MEDIA_HOST_SUFFIXES = [
  ".supabase.co",
  ".supabase.in",
  ".googleusercontent.com", // OAuth-supplied avatars
  ".sokosauti.com",
  ".lovable.app",
];
const mediaUrl = z
  .string()
  .max(1000)
  .refine((v) => {
    if (!v) return true;
    if (v.startsWith("/")) return true;
    try {
      const u = new URL(v);
      if (u.protocol !== "https:") return false;
      const host = u.hostname.toLowerCase();
      return ALLOWED_MEDIA_HOST_SUFFIXES.some((s) => host === s.slice(1) || host.endsWith(s));
    } catch {
      return false;
    }
  }, "Media URL must be a relative path or hosted on an allowed domain");

const UpdateSchema = z.object({
  display_name: z.string().min(1).max(80).optional(),
  handle: z.string().min(2).max(40).regex(/^[a-z0-9_]+$/i, "Letters, numbers, underscores only").optional(),
  bio: z.string().max(500).optional().nullable(),
  avatar_url: mediaUrl.optional().nullable(),
  cover_url: mediaUrl.optional().nullable(),

  instagram_handle: z.string().regex(handleRe, "Invalid handle").max(40).optional().nullable(),
  tiktok_handle: z.string().regex(handleRe, "Invalid handle").max(40).optional().nullable(),
  x_handle: z.string().regex(handleRe, "Invalid handle").max(40).optional().nullable(),
  instagram_followers: z.number().int().min(0).max(10_000_000_000).optional().nullable(),
  tiktok_followers: z.number().int().min(0).max(10_000_000_000).optional().nullable(),
  x_followers: z.number().int().min(0).max(10_000_000_000).optional().nullable(),
  // Marketplace listing fields (required to upgrade)
  niche: z.string().min(2).max(60).optional().nullable(),
  region: z.string().min(2).max(60).optional().nullable(),
  city: z.string().min(2).max(60).optional().nullable(),
  languages: z.array(z.string().min(2).max(40)).max(10).optional().nullable(),
});



export const updateProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => UpdateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId, claims } = context as any;
    const patch: Record<string, unknown> = { ...data };
    if (typeof patch.handle === "string") patch.handle = (patch.handle as string).toLowerCase();

    if (patch.handle) {
      const { data: current } = await supabase
        .from("profiles")
        .select("handle, handle_updated_at")
        .eq("id", userId)
        .maybeSingle();

      const { data: brandIdentity } = await supabase
        .from("brand_identities")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();

      const currentHandle = ((current as any)?.handle ?? "").toLowerCase();
      const nextHandle = (patch.handle as string).toLowerCase();

      if (nextHandle === currentHandle) {
        delete patch.handle;
      } else {
        const email = (claims as any)?.email as string | undefined;
        const isPiUser = isPiEmail(email);

        if (brandIdentity) {
          throw new Error("Your brand username is managed on SokoSauti.com and can't be changed here.");
        }

        if (isPiUser) {
          throw new Error("Your username is linked to your Pi Network username and can't be changed here.");
        }

        const last = (current as any)?.handle_updated_at as string | null | undefined;
        if (last) {
          const diffMs = Date.now() - new Date(last).getTime();
          const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
          if (diffMs < THIRTY_DAYS) {
            const daysLeft = Math.ceil((THIRTY_DAYS - diffMs) / (24 * 60 * 60 * 1000));
            throw new Error(`You can change your username once a month. Try again in ${daysLeft} day${daysLeft === 1 ? "" : "s"}.`);
          }
        }

        const { data: clash } = await supabase
          .from("profiles")
          .select("id")
          .eq("handle", nextHandle)
          .neq("id", userId)
          .maybeSingle();
        if (clash) throw new Error("That username is taken");

        patch.handle_updated_at = new Date().toISOString();
      }
    }

    if (Object.keys(patch).length === 0) return { ok: true };

    const { error } = await supabase.from("profiles").update(patch as any).eq("id", userId);
    if (error) throw error;
    try {
      const { data: prof } = await supabase
        .from("profiles")
        .select("is_premium")
        .eq("id", userId)
        .maybeSingle();
      if (prof?.is_premium) {
        const { pushToMarketplace } = await import("@/lib/marketplace.server");
        await pushToMarketplace(userId, "upserted");
      }
    } catch (e) {
      console.error("[updateProfile marketplace push]", e);
    }
    return { ok: true };
  });


export const disableAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    // `disabled` is a protected profile column: protect_profile_sensitive_fields
    // reverts it for user clients, so the signed-in user's own row is written
    // with the admin client (requireSupabaseAuth already proved who they are).
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ disabled: true })
      .eq("id", userId);
    if (error) throw new Error("Couldn't disable your account");
    return { ok: true };
  });

/**
 * Stops Paystack charging a deleted account's card BEFORE the auth user goes:
 * the cascade removes the premium_subscriptions row, and with it the only
 * handle on the subscription. Only creators plans are touched; the same email
 * may hold a SokoSauti brand subscription on the shared Paystack customer.
 * Best effort, so the user can always exercise their right to erasure.
 */
async function stopPremiumBilling(userId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The lifecycle tables are newer than some generated types; read untyped.
  const admin = supabaseAdmin as unknown as SupabaseClient;
  if (process.env.PAYSTACK_SECRET_KEY) {
    try {
      const subs = await import("@/lib/billing/paystack-subscriptions.server");
      const { data } = await admin
        .from("premium_subscriptions")
        .select(
          "user_id, paystack_subscription_code, paystack_email_token, paystack_customer_code, auto_renew",
        )
        .eq("user_id", userId);
      const rows = (data ?? []) as unknown as Array<{
        user_id: string;
        paystack_subscription_code: string | null;
        paystack_email_token: string | null;
        paystack_customer_code: string | null;
        auto_renew: boolean | null;
      }>;
      for (const row of rows) {
        if (row.paystack_subscription_code) {
          const token = await subs.ensureEmailToken(admin, row);
          if (!token) {
            console.warn(
              "[deleteAccount] Paystack disable skipped, no email token for",
              row.paystack_subscription_code,
            );
            continue;
          }
          const r = await subs.disableSubscription(row.paystack_subscription_code, token);
          if (!r.ok)
            console.warn(
              "[deleteAccount] Paystack disable failed for",
              row.paystack_subscription_code,
              r.message,
            );
        } else if (
          row.auto_renew &&
          row.paystack_customer_code &&
          !(await subs.customerCodeShared(admin, row.paystack_customer_code, userId))
        ) {
          // Paystack is charging but the code was lost: disable the customer's
          // live subscriptions on creators plans (never when another account
          // shares the customer: theirs would go too).
          const { getPaystackCustomerId } = await import("@/lib/billing/paystack-customers.server");
          const customerId = await getPaystackCustomerId(row.paystack_customer_code);
          if (customerId) await subs.disableAllActiveSubscriptions(admin, { customerId });
        }
      }
    } catch (e) {
      console.warn("[deleteAccount] Paystack disable on delete failed", e);
    }
  }
  // The saved card authorization goes with the account.
  try {
    await admin.from("premium_subscription_secrets").delete().eq("user_id", userId);
  } catch (e) {
    console.warn("[deleteAccount] premium_subscription_secrets purge failed", e);
  }
}

export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    await stopPremiumBilling(userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (error) throw error;
    return { ok: true };
  });

export const myEngagement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data: posts } = await supabase.from("posts").select("id,views").eq("creator_id", userId);
    const ids = (posts ?? []).map((p: any) => p.id);
    if (ids.length === 0) return { likes: 0, views: 0 };
    const [{ count: likes }] = await Promise.all([
      supabase.from("likes").select("post_id", { count: "exact", head: true }).in("post_id", ids),
    ]);
    const views = (posts ?? []).reduce((s: number, p: any) => s + (p.views ?? 0), 0);
    return { likes: likes ?? 0, views };
  });

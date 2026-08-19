import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Pi Network premium pricing. Testnet uses the same amount so the flow is
// identical when Pi mainnet goes live.
export const PI_PREMIUM_AMOUNT = 240; // π / month
export const PI_PREMIUM_MEMO = "SokoSauti Creators Premium — 1 month";
export const PI_PREMIUM_PURPOSE = "premium_subscription_1mo";

/**
 * Called from the Pi SDK's `onReadyForServerApproval` callback.
 * Verifies the payment against the Pi Platform, checks it belongs to the
 * current user, records it locally, then approves it server-to-server.
 */
export const approvePiPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ paymentId: z.string().min(6).max(120) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { getPiPayment, approvePiPayment, assertPaidToAppWallet } = await import("@/lib/pi-payments.server");
    const remote = await getPiPayment(data.paymentId);
    assertPaidToAppWallet(remote);

    // Bind to caller: metadata.user_id must match the authenticated user.
    const metaUserId = (remote.metadata as Record<string, unknown> | null)?.user_id;
    if (metaUserId !== context.userId) {
      throw new Error("Payment does not belong to the current user.");
    }
    if ((remote.metadata as Record<string, unknown> | null)?.purpose !== PI_PREMIUM_PURPOSE) {
      throw new Error("Payment purpose mismatch.");
    }
    if (Number(remote.amount) < PI_PREMIUM_AMOUNT) {
      throw new Error(`Payment amount ${remote.amount} is less than ${PI_PREMIUM_AMOUNT} π.`);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin
      .from("pi_payments")
      .upsert(
        {
          pi_payment_id: remote.identifier,
          user_id: context.userId,
          amount: remote.amount,
          memo: remote.memo,
          metadata: remote.metadata ?? {},
          network: remote.network ?? "testnet",
          status: "created",
        } as never,
        { onConflict: "pi_payment_id" },
      );

    await approvePiPayment(data.paymentId);

    await supabaseAdmin
      .from("pi_payments")
      .update({ status: "approved", approved_at: new Date().toISOString(), updated_at: new Date().toISOString() } as never)
      .eq("pi_payment_id", remote.identifier);

    return { ok: true as const };
  });

/**
 * Called from the Pi SDK's `onReadyForServerCompletion` callback with the
 * on-chain txid. Completes the payment server-to-server, then grants premium.
 */
export const completePiPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ paymentId: z.string().min(6).max(120), txid: z.string().min(6).max(200) })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { getPiPayment, completePiPayment, assertPaidToAppWallet } = await import("@/lib/pi-payments.server");
    const remote = await getPiPayment(data.paymentId);
    assertPaidToAppWallet(remote);
    const metaUserId = (remote.metadata as Record<string, unknown> | null)?.user_id;
    if (metaUserId !== context.userId) {
      throw new Error("Payment does not belong to the current user.");
    }
    if ((remote.metadata as Record<string, unknown> | null)?.purpose !== PI_PREMIUM_PURPOSE) {
      throw new Error("Payment purpose mismatch.");
    }

    await completePiPayment(data.paymentId, data.txid);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Testnet payments confirm the wallet flow works but MUST NOT grant
    // Premium — mainnet is not live yet. Record the completion and stop.
    const network = (remote.network ?? "testnet").toLowerCase();
    if (network !== "mainnet") {
      await supabaseAdmin
        .from("pi_payments")
        .update({
          status: "completed",
          txid: data.txid,
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        } as never)
        .eq("pi_payment_id", remote.identifier);
      return { ok: true as const, testnet: true as const };
    }

    const { error } = await supabaseAdmin.rpc("activate_pi_grant", {
      _user_id: context.userId,
      _pi_payment_id: remote.identifier,
      _amount: Number(remote.amount),
      _txid: data.txid,
    });
    if (error) throw new Error(error.message);

    try {
      const { pushToMarketplace } = await import("@/lib/marketplace.server");
      await pushToMarketplace(context.userId, "upserted");
    } catch (e) {
      console.error("[marketplace push failed]", e);
    }

    return { ok: true as const, testnet: false as const };
  });

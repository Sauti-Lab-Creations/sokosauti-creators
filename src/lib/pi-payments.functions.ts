import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { LEGACY_PURPOSE, PI_PREMIUM_MONTHLY, PURPOSE } from "@/lib/billing/pricing";
import { isRenewal, nextPeriodEnd, periodEnd } from "@/lib/billing/plan-lifecycle";

// Pi Network premium pricing: one month at a time, mainnet only. Testnet uses
// the same amount so the flow is identical, but never activates Premium.
// The Pi API names the networks "Pi Network" and "Pi Testnet"; piNetwork()
// maps them to the "mainnet" / "testnet" stored in pi_payments.
export const PI_PREMIUM_AMOUNT = PI_PREMIUM_MONTHLY; // π / month
export const PI_PREMIUM_MEMO = "SokoSauti Creators Premium — 1 month";
export const PI_PREMIUM_PURPOSE = PURPOSE;
/** Payments started before the lifecycle release carry the old purpose. */
const PI_PURPOSES: readonly unknown[] = [PURPOSE, LEGACY_PURPOSE];

function isPremiumPurpose(metadata: unknown): boolean {
  return PI_PURPOSES.includes((metadata as Record<string, unknown> | null)?.purpose);
}

/**
 * Applies one verified mainnet Pi payment exactly once: claims 'PI-{id}' in
 * payment_fulfillments, writes the premium_grants ledger row through
 * activate_pi_grant (which also refuses testnet), extends the Premium period
 * by a month (from the current end when it is still running), and retires any
 * card subscription Paystack was still charging. Runs BEFORE the payment is
 * completed with Pi, so on any failure it releases the claim and removes the
 * ledger row this call wrote, and the Pi SDK's incomplete-payment callback
 * (which calls completePiPremium again) can apply it.
 */
async function grantPiPremium(args: {
  userId: string;
  paymentId: string;
  amountPi: number;
  txid: string;
}): Promise<{ applied: boolean }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The lifecycle tables are newer than some generated types; write untyped.
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const reference = `PI-${args.paymentId}`;

  const { data: claimed, error: claimErr } = await admin
    .from("payment_fulfillments")
    .upsert(
      {
        reference,
        provider: "pi",
        user_id: args.userId,
        purpose: PURPOSE,
        source: "pi_complete",
        event: "pi.complete",
        amount_minor: null,
        currency: "PI",
        details: { pi_payment_id: args.paymentId, txid: args.txid, amount_pi: args.amountPi },
      },
      { onConflict: "reference", ignoreDuplicates: true },
    )
    .select("reference");
  if (claimErr) throw new Error(claimErr.message);
  if (!claimed || claimed.length === 0) return { applied: false };

  // The ledger row this call wrote, removed again if the grant fails. A row
  // that was already there (written before this call) is never removed.
  let insertedGrantId: string | null = null;
  try {
    const { loadLiveSubscription, retireSupersededSubscription } =
      await import("@/lib/billing/paystack-subscriptions.server");
    const { activatePremium } = await import("@/lib/billing/activate.server");

    const { data: before, error: beforeErr } = await admin
      .from("premium_grants")
      .select("id")
      .eq("pi_payment_id", args.paymentId)
      .maybeSingle();
    if (beforeErr) throw new Error(beforeErr.message);

    // The ledger row carries the same end the lifecycle row is about to get.
    const now = new Date();
    const row = await loadLiveSubscription(admin, args.userId);
    const target = { plan: "premium" as const, billing: "monthly" as const };
    const { end } = nextPeriodEnd({
      now,
      billing: "monthly",
      currentEnd: row ? periodEnd(row) : null,
      renewal: row ? isRenewal(row, target, now) : false,
    });
    const { data: grantId, error: ledgerErr } = await admin.rpc("activate_pi_grant", {
      _user_id: args.userId,
      _pi_payment_id: args.paymentId,
      _amount: args.amountPi,
      _txid: args.txid,
      _expires_at: end.toISOString(),
    });
    if (ledgerErr) throw new Error(ledgerErr.message);
    if (!before && typeof grantId === "string") insertedGrantId = grantId;

    const activation = await activatePremium(admin, {
      userId: args.userId,
      billing: "monthly",
      currency: "PI",
      paymentMethod: "pi_network",
      amountPaid: args.amountPi,
      channel: "pi",
      autoRenew: false,
      reference,
    });
    // Paying with Pi takes over from any card subscription Paystack was still
    // charging. Best effort: it logs its own failures and never throws.
    await retireSupersededSubscription(
      admin,
      { userId: args.userId, ...activation.previous },
      { planCode: null },
    );
  } catch (e) {
    if (insertedGrantId) {
      const { error: undoErr } = await admin
        .from("premium_grants")
        .delete()
        .eq("id", insertedGrantId);
      if (undoErr) console.error("[pi] premium_grants rollback failed", reference, undoErr.message);
    }
    const { error: releaseErr } = await admin
      .from("payment_fulfillments")
      .delete()
      .eq("reference", reference);
    if (releaseErr) console.error("[pi] claim release failed", reference, releaseErr.message);
    throw e;
  }
  return { applied: true };
}

/**
 * Called from the Pi SDK's `onReadyForServerApproval` callback.
 * Verifies the payment against the Pi Platform, checks it belongs to the
 * current user, records it locally, then approves it server-to-server.
 *
 * This is the last step before any Pi moves (the pioneer signs only after
 * approval), so it is where a new Premium is held to the marketplace profile
 * rules, exactly as startPremiumCheckout does for Paystack. A refused payment
 * is cancelled at Pi. Completion and incomplete-payment recovery are never
 * gated: by then the Pi has been paid.
 */
export const approvePiPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ paymentId: z.string().min(6).max(120) }).parse(d))
  .handler(async ({ data, context }) => {
    const { getPiPayment, approvePiPayment, cancelPiPayment, assertPaidToAppWallet, piNetwork } =
      await import("@/lib/pi-payments.server");
    const remote = await getPiPayment(data.paymentId);
    assertPaidToAppWallet(remote);

    // Bind to caller: metadata.user_id must match the authenticated user.
    const metaUserId = (remote.metadata as Record<string, unknown> | null)?.user_id;
    if (metaUserId !== context.userId) {
      throw new Error("Payment does not belong to the current user.");
    }
    if (!isPremiumPurpose(remote.metadata)) {
      throw new Error("Payment purpose mismatch.");
    }
    if (Number(remote.amount) < PI_PREMIUM_AMOUNT) {
      throw new Error(`Payment amount ${remote.amount} is less than ${PI_PREMIUM_AMOUNT} π.`);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Gate: a new Premium needs the marketplace listing fields; a renewal
    // (Premium now, or ended within the notice window) never does. Read from
    // the database, never from the payment's metadata. Refused payments are
    // cancelled at Pi; nothing is recorded or approved.
    const { gatePiApproval } = await import("@/lib/billing/listing-readiness.server");
    await gatePiApproval(supabaseAdmin as unknown as SupabaseClient, {
      userId: context.userId,
      payment: remote,
      cancel: cancelPiPayment,
    });

    await supabaseAdmin.from("pi_payments").upsert(
      {
        pi_payment_id: remote.identifier,
        user_id: context.userId,
        amount: remote.amount,
        memo: remote.memo,
        metadata: remote.metadata ?? {},
        network: piNetwork(remote.network),
        status: "created",
      } as never,
      { onConflict: "pi_payment_id" },
    );

    await approvePiPayment(data.paymentId);

    await supabaseAdmin
      .from("pi_payments")
      .update({
        status: "approved",
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as never)
      .eq("pi_payment_id", remote.identifier);

    return { ok: true as const };
  });

/**
 * Called from the Pi SDK's `onReadyForServerCompletion` callback with the
 * on-chain txid, and again from its incomplete-payment callback when an
 * earlier completion did not finish. On mainnet, Premium is granted (once per
 * payment) BEFORE the payment is completed with Pi: a failed grant leaves the
 * payment incomplete, so Pi hands it back for another try instead of the
 * pioneer paying for nothing. Testnet payments are completed and recorded but
 * never grant Premium.
 */
export const completePiPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ paymentId: z.string().min(6).max(120), txid: z.string().min(6).max(200) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const {
      getPiPayment,
      completePiPayment,
      assertPaidToAppWallet,
      piNetwork,
      piTransactionVerified,
    } = await import("@/lib/pi-payments.server");
    const remote = await getPiPayment(data.paymentId);
    assertPaidToAppWallet(remote);
    const metaUserId = (remote.metadata as Record<string, unknown> | null)?.user_id;
    if (metaUserId !== context.userId) {
      throw new Error("Payment does not belong to the current user.");
    }
    if (!isPremiumPurpose(remote.metadata)) {
      throw new Error("Payment purpose mismatch.");
    }
    if (Number(remote.amount) < PI_PREMIUM_AMOUNT) {
      throw new Error(`Payment amount ${remote.amount} is less than ${PI_PREMIUM_AMOUNT} π.`);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // The Pi API says "Pi Network" / "Pi Testnet"; store "mainnet" / "testnet"
    // (activate_pi_grant reads it). This also rewrites a row an earlier build
    // approved with Pi's display name, and records a payment whose approval
    // did not get as far as writing the row.
    const network = piNetwork(remote.network);
    const mainnet = network === "mainnet";
    const { error: recordErr } = await supabaseAdmin.from("pi_payments").upsert(
      {
        pi_payment_id: remote.identifier,
        user_id: context.userId,
        amount: remote.amount,
        memo: remote.memo,
        metadata: remote.metadata ?? {},
        network,
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "pi_payment_id" },
    );
    if (recordErr) throw new Error("Couldn't record your Pi payment. Please try again.");

    if (mainnet) {
      // Only the payment's own transaction, verified on chain by Pi, unlocks Premium.
      if (!piTransactionVerified(remote, data.txid)) {
        throw new Error("Your Pi transaction isn't confirmed yet. Please try again in a moment.");
      }
      await grantPiPremium({
        userId: context.userId,
        paymentId: remote.identifier,
        amountPi: Number(remote.amount),
        txid: data.txid,
      });
    }

    // A repeated callback for a payment Pi already completed only re-records it.
    if (!remote.status?.developer_completed) {
      await completePiPayment(data.paymentId, data.txid);
    }

    await supabaseAdmin
      .from("pi_payments")
      .update({
        status: "completed",
        txid: data.txid,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as never)
      .eq("pi_payment_id", remote.identifier);

    if (mainnet) {
      // Best effort and bounded; never throws.
      const { pushPremiumToMarketplace } = await import("@/lib/billing/activate.server");
      await pushPremiumToMarketplace(context.userId);
    }

    return { ok: true as const, testnet: !mainnet };
  });

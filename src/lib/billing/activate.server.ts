// What a verified Premium payment does to the account. Used by Paystack
// fulfilment (webhook relay and the browser verify) and by Pi completion, so
// every payment unlocks Premium the same way. A port of SokoSauti's
// activatePaidPlan without credits: the creators entitlement is the
// premium_subscriptions row itself, which a database trigger mirrors into
// profiles (is_premium, verified, premium_expires_at). See docs/premium-lifecycle.md.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isRenewal, nextPeriodEnd, periodEnd } from "./plan-lifecycle";
import { loadLiveSubscription } from "./paystack-subscriptions.server";
import type { Billing, Plan } from "./pricing";

export { addCycle } from "./plan-lifecycle";

const TABLE = "premium_subscriptions";
const SECRETS = "premium_subscription_secrets";

export interface ActivateAuthorization {
  code: string | null;
  reusable: boolean;
  brand?: string | null;
  last4?: string | null;
}

export interface ActivateOptions {
  userId: string;
  /** Always Premium; kept for parity with SokoSauti's signature. */
  plan?: Plan;
  billing: Billing;
  currency: string;
  paymentMethod: "paystack" | "pi_network";
  /** Major units (KES 650 → 650), as stored in amount_paid. */
  amountPaid: number;
  /** Minor units for the premium_grants ledger; defaults to amountPaid × 100. */
  amountMinor?: number;
  /** Paystack reference or 'PI-{paymentId}'; a retry with the same one never extends twice. */
  reference?: string | null;
  customerCode?: string | null;
  subscriptionCode?: string | null;
  emailToken?: string | null;
  /** Normalised Paystack channel, or `pi`. */
  channel?: string | null;
  /** The charge's authorization; card details are stored only when reusable. */
  authorization?: ActivateAuthorization | null;
  /** Paystack plan the subscription that bills next is on. */
  planCode?: string | null;
  /** True only when a Paystack subscription will charge the next period. */
  autoRenew?: boolean;
  /** Extend the running period instead of starting over; derived from the row when omitted. */
  renewal?: boolean;
  /** The new period starts no earlier than this (a scheduled change charged early). */
  notBefore?: Date | null;
}

export interface PreviousSubscription {
  plan: string | null;
  billing_interval: string | null;
  paystack_subscription_code: string | null;
  paystack_email_token: string | null;
  paystack_plan_code: string | null;
}

export interface ActivateResult {
  /** End of the paid period this activation leaves the row on. */
  periodEnd: Date;
  /** The row as it was before this activation, for retiring a superseded subscription. */
  previous: PreviousSubscription;
}

/**
 * Activates or renews Premium. A renewal of a running period extends it from
 * its end; anything else starts now (or at `notBefore`). Then records the
 * payment in the premium_grants ledger (Paystack payments only; Pi writes its
 * own through activate_pi_grant).
 */
export async function activatePremium(
  admin: SupabaseClient,
  opts: ActivateOptions,
): Promise<ActivateResult> {
  const now = new Date();
  const plan: Plan = opts.plan ?? "premium";

  // Never INSERT here: a direct insert would race signups and other payments.
  // The RPC creates the Free row under an advisory lock when there is none.
  let existing = await loadLiveSubscription(admin, opts.userId);
  if (!existing) {
    const { error: rpcErr } = await admin.rpc("ensure_premium_row", { _user_id: opts.userId });
    if (rpcErr) throw rpcErr;
    existing = await loadLiveSubscription(admin, opts.userId);
    if (!existing) throw new Error("no_subscription_row");
  }

  const renewal = opts.renewal ?? isRenewal(existing, { plan, billing: opts.billing }, now);
  const base = opts.notBefore && opts.notBefore.getTime() > now.getTime() ? opts.notBefore : now;
  const { start, end } = nextPeriodEnd({
    now: base,
    billing: opts.billing,
    currentEnd: periodEnd(existing),
    renewal,
  });
  const reusable = opts.authorization?.reusable === true;
  // A retry of the same payment (something after the row update failed, so
  // the fulfilment claim was released) must not extend the period a second
  // time: the row already carries this reference, its period stands.
  const samePayment = !!opts.reference && existing.last_payment_reference === opts.reference;

  const row: Record<string, unknown> = {
    plan,
    status: "active",
    started_at: now.toISOString(),
    payment_method: opts.paymentMethod,
    currency: opts.currency,
    amount_paid: opts.amountPaid,
    billing_interval: opts.billing,
    auto_renew: opts.autoRenew === true,
    cancel_at_period_end: false,
    pending_plan: null,
    pending_billing: null,
    pending_effective_at: null,
    pending_requested_at: null,
    previous_plan: null,
    previous_plan_ended_at: null,
    payment_failed_at: null,
    updated_at: now.toISOString(),
  };
  if (!samePayment) {
    row["expires_at"] = end.toISOString();
    row["current_period_start"] = start.toISOString();
    row["current_period_end"] = end.toISOString();
  }
  if (opts.channel !== undefined) row["payment_channel"] = opts.channel;
  if (opts.planCode != null) row["paystack_plan_code"] = opts.planCode;
  if (reusable) {
    row["paystack_card_brand"] = opts.authorization?.brand ?? null;
    row["paystack_card_last4"] = opts.authorization?.last4 ?? null;
  }
  if (opts.reference != null) row["last_payment_reference"] = opts.reference;

  if (opts.paymentMethod === "paystack") {
    // Only write the fields the caller actually knows about. The verify path
    // has no subscription code / email token, and blanking them here would
    // break "Manage card" for a paying customer.
    if (opts.customerCode != null) row["paystack_customer_code"] = opts.customerCode;
    if (opts.subscriptionCode != null) row["paystack_subscription_code"] = opts.subscriptionCode;
    if (opts.emailToken != null) row["paystack_email_token"] = opts.emailToken;
  }

  const { data: updated, error: updateErr } = await admin
    .from(TABLE)
    .update(row)
    .eq("user_id", opts.userId)
    .eq("environment", "live")
    .select("id");
  if (updateErr) throw updateErr;
  // Zero rows means the fulfilment claim must be released and the event retried.
  if (!updated || updated.length === 0) throw new Error("subscription_update_missed");

  if (reusable && opts.authorization?.code) {
    // Service-role table; a scheduled billing change needs this to subscribe the card later.
    const { error: secretErr } = await admin.from(SECRETS).upsert(
      {
        user_id: opts.userId,
        environment: "live",
        paystack_authorization_code: opts.authorization.code,
        updated_at: now.toISOString(),
      },
      { onConflict: "user_id,environment" },
    );
    if (secretErr) console.error("premium_subscription_secrets upsert failed", secretErr.message);
  }

  // On a retried reference the row kept its period; report that one.
  const resultEnd = samePayment ? (periodEnd(existing) ?? end) : end;

  // The payment ledger (premium_grants), one row per Paystack reference. A
  // retry hits the unique reference index, which is fine.
  if (opts.paymentMethod === "paystack" && opts.reference) {
    const { error: ledgerErr } = await admin.from("premium_grants").insert({
      creator_id: opts.userId,
      grant_type: "paid",
      paystack_reference: opts.reference,
      amount_cents: Math.round(opts.amountMinor ?? opts.amountPaid * 100),
      currency: opts.currency,
      expires_at: resultEnd.toISOString(),
    });
    if (ledgerErr && (ledgerErr as { code?: string }).code !== "23505") throw ledgerErr;
  }

  return {
    periodEnd: resultEnd,
    previous: {
      plan: existing.plan ?? null,
      billing_interval: existing.billing_interval ?? null,
      paystack_subscription_code: existing.paystack_subscription_code ?? null,
      paystack_email_token: existing.paystack_email_token ?? null,
      paystack_plan_code: existing.paystack_plan_code ?? null,
    },
  };
}

/**
 * Tells the SokoSauti creator directory about the new period (is_premium,
 * premium_expires_at). Best effort and bounded: waits at most `waitMs` for the
 * push (which retries for up to ~13 s) so a relayed webhook still answers
 * SokoSauti in time; never throws.
 */
export async function pushPremiumToMarketplace(userId: string, waitMs = 5000): Promise<boolean> {
  try {
    const { pushToMarketplace } = await import("@/lib/marketplace.server");
    const push = pushToMarketplace(userId, "upserted").catch((e: unknown) => {
      console.error("[billing] marketplace push failed", e);
      return false;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), waitMs);
    });
    const result = await Promise.race([push, timeout]);
    if (timer) clearTimeout(timer);
    return result;
  } catch (e) {
    console.error("[billing] marketplace push failed", e);
    return false;
  }
}

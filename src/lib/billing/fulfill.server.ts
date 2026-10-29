// Exactly-once fulfilment for Premium payments made through Paystack.
//
// The relayed webhook (and the direct one) and the browser verify call this.
// The paid transaction reference is the primary key of payment_fulfillments;
// we claim it with INSERT ... ON CONFLICT DO NOTHING RETURNING and only
// activate when the row was actually inserted. If activating fails the claim
// is released and the error is rethrown, so the caller answers 500 and
// Paystack (through SokoSauti) retries.
//
// Amount and currency are checked against the frozen Paystack plan amount or
// our own price list; metadata alone is never trusted. Renewal charges raised
// by a Paystack subscription carry no metadata at all; they are resolved
// through the creators plan code and the customer. A plan code that is not a
// creators plan (SokoSauti's, on the shared merchant account) is ignored, never
// thrown. A port of the plan branch of SokoSauti's fulfillPaystackPayment.
// See docs/premium-lifecycle.md.

import type { SupabaseClient } from "@supabase/supabase-js";
import { activatePremium, pushPremiumToDirectory } from "./activate.server";
import {
  cardSubscriptionWanted,
  expectedPlanAmount,
  inferBilling,
  isCreatorsMetadata,
  isStaleSubscriptionCharge,
  notBeforeFor,
  pickMetadata,
  subscriptionTerms,
  type KnownPlan,
} from "./fulfill-rules";
import { channelFromPaystack, isRenewal } from "./plan-lifecycle";
import {
  fetchPaystackPlanId,
  findPaystackPlanByCode,
  getOrCreatePaystackPlan,
} from "./paystack-plans.server";
import {
  customerCodeShared,
  disableAllActiveSubscriptions,
  disableSubscription,
  ensureEmailToken,
  findActiveSubscription,
  loadLiveSubscription,
  pickRowByAuthorization,
  retireSupersededSubscription,
  rowBySubscriptionCode,
  rowsByCustomerCode,
  subscribeCard,
  type SubscriptionRow,
} from "./paystack-subscriptions.server";
import { LEGACY_PURPOSE, isBilling, isCurrency, isPlan, type Billing, type Plan } from "./pricing";

const TABLE = "premium_subscriptions";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export interface PaystackTx {
  reference: string;
  status?: unknown;
  amount?: unknown; // minor units
  currency?: unknown;
  metadata?: unknown;
  customer?: unknown; // { id, customer_code, ... }
  channel?: unknown;
  paid_at?: unknown;
  authorization?: unknown; // { authorization_code, reusable, brand, last4, channel }
  plan?: unknown; // { id, plan_code, interval, currency, amount }; {} or undefined when none
}

export interface FulfillInput {
  tx: PaystackTx;
  /** Where the payment was confirmed: a relayed or direct webhook, or the browser verify. */
  source: "webhook" | "relay" | "direct" | "verify";
  event?: string | null;
  /** Fallback metadata (e.g. invoice metadata) when the transaction's lacks a user. */
  fallbackMeta?: Json;
  subscriptionCode?: string | null;
  emailToken?: string | null;
  /** verify: the signed-in caller; the payment must belong to them. */
  expectedUserId?: string;
}

export type FulfillResult =
  | { outcome: "granted"; purpose: "plan"; userId: string; detail: Json }
  | { outcome: "duplicate"; userId: string | null }
  | { outcome: "rejected"; reason: string; userId?: string | null }
  | { outcome: "ignored"; reason: string };

type Purchase = { purpose: "plan"; userId: string; plan: Plan; billing: Billing };

export async function fulfillPremiumPayment(
  admin: SupabaseClient,
  input: FulfillInput,
): Promise<FulfillResult> {
  const { tx } = input;
  const reference = str(tx.reference);
  if (!reference) return { outcome: "ignored", reason: "no_reference" };
  if (tx.status !== undefined && tx.status !== "success") {
    return { outcome: "ignored", reason: "not_successful" };
  }

  const meta = pickMetadata(tx.metadata, input.fallbackMeta);
  const ours = isCreatorsMetadata(meta);
  const amountMinor = Math.round(Number(tx.amount ?? 0));
  const currency = str(tx.currency)?.toUpperCase() ?? null;
  if (!currency || !isCurrency(currency)) {
    return { outcome: "rejected", reason: "unsupported_currency" };
  }
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
    return { outcome: "rejected", reason: "invalid_amount" };
  }
  const metaCurrency = ours ? str(meta["currency"])?.toUpperCase() : null;
  if (metaCurrency && metaCurrency !== currency) {
    return { outcome: "rejected", reason: "currency_mismatch" };
  }

  const customer = obj(tx.customer);
  const customerCode = str(customer["customer_code"]);
  const txPlan = obj(tx.plan);
  const txPlanCode = str(txPlan["plan_code"]);
  const authorization = obj(tx.authorization);

  // ── Work out what was bought and what it should cost ─────────────
  let existing: SubscriptionRow | null = null;
  let knownPlan: KnownPlan | null = null;
  let resolvedByPlanCode = false;

  // 1. Our own checkout metadata (first charge). Only creators metadata names
  //    a creators account; the legacy purpose was always one month of Premium.
  let plan: unknown = ours ? "premium" : undefined;
  let billing: unknown = ours
    ? meta["purpose"] === LEGACY_PURPOSE && !isBilling(meta["billing"])
      ? "monthly"
      : meta["billing"]
    : undefined;
  let userId = ours ? str(meta["user_id"]) : null;

  // 2. A caller that knows the subscription code.
  if ((!isPlan(plan) || !userId) && input.subscriptionCode) {
    const row = await rowBySubscriptionCode(admin, input.subscriptionCode);
    if (row?.user_id) {
      userId = row.user_id;
      existing = row;
    }
    if (!isPlan(plan) && isPlan(row?.plan)) plan = row?.plan;
  }

  // 3. A subscription charge: plan code + customer code, no metadata.
  if ((!isPlan(plan) || !userId) && txPlanCode) {
    knownPlan = await findPaystackPlanByCode(admin, txPlanCode);
    // Not a creators plan: SokoSauti's (or another product's) charge on the
    // shared merchant account. Never ours to apply, never worth a retry.
    if (!knownPlan) return { outcome: "ignored", reason: "unknown_plan_code" };
    plan = knownPlan.plan;
    billing = knownPlan.billing;
    resolvedByPlanCode = true;
    if (!userId) {
      if (!customerCode) return { outcome: "ignored", reason: "unknown_purchase" };
      // Two accounts can share a customer code (an email was reused); the
      // saved card authorization tells them apart.
      const rows = await rowsByCustomerCode(admin, customerCode);
      const row = await pickRowByAuthorization(
        admin,
        rows,
        str(authorization["authorization_code"]) ?? null,
      );
      if (!row && rows.length > 1) return { outcome: "rejected", reason: "ambiguous_customer" };
      if (row?.user_id) {
        userId = row.user_id;
        existing = row;
      }
    }
  }

  // 4. Still nothing we sell to someone we know.
  if (!userId || !isPlan(plan)) return { outcome: "ignored", reason: "unknown_purchase" };
  const cycle: Billing = isBilling(billing) ? billing : inferBilling(amountMinor, currency, plan);
  const want = expectedPlanAmount({ plan, billing: cycle, currency, knownPlan });
  if (want.currency !== currency)
    return { outcome: "rejected", reason: "currency_mismatch", userId };
  const expected = want.amountMinor;
  const purchase: Purchase = { purpose: "plan", userId, plan, billing: cycle };

  if (input.expectedUserId && purchase.userId !== input.expectedUserId) {
    return { outcome: "rejected", reason: "user_mismatch", userId: purchase.userId };
  }
  if (amountMinor < expected) {
    console.warn("paystack fulfill: underpaid", { reference, expected, amountMinor, currency });
    return { outcome: "rejected", reason: "amount_mismatch", userId: purchase.userId };
  }

  const claim = async (purpose: string, details: Json) => {
    const { data, error } = await admin
      .from("payment_fulfillments")
      .upsert(
        {
          reference,
          provider: "paystack",
          user_id: purchase.userId,
          purpose,
          source: input.source,
          event: input.event ?? null,
          amount_minor: amountMinor,
          currency,
          details,
        },
        { onConflict: "reference", ignoreDuplicates: true },
      )
      .select("reference");
    if (error) throw error;
    return !!data && data.length > 0;
  };

  // Customer-wide Paystack calls (list / disable by customer id) would reach
  // another creators account's subscriptions when the customer code is
  // shared. (SokoSauti subscriptions on the same customer are filtered out by
  // plan inside those calls.)
  const customerShared = async () =>
    customerCode ? customerCodeShared(admin, customerCode, purchase.userId) : false;

  // ── A suspended account (child safety, src/lib/reports.server.ts) ──
  // Its payment is recorded for a refund (support finds it with purpose =
  // 'suspended_hold') and nothing else happens: no Premium, no card
  // subscription, no listing push. A failed lookup throws before anything is
  // claimed, so the webhook is retried.
  const { data: suspension, error: suspensionErr } = await admin
    .from("account_suspensions")
    .select("report_id,created_at")
    .eq("user_id", purchase.userId)
    .maybeSingle();
  if (suspensionErr) throw suspensionErr;
  if (suspension) {
    const held = suspension as { report_id: string | null; created_at: string | null };
    const claimedHold = await claim("suspended_hold", {
      reason: "account_suspended",
      refund_due: true,
      report_id: held.report_id,
      suspended_at: held.created_at,
      plan: purchase.plan,
      billing: purchase.billing,
      plan_code: txPlanCode ?? null,
      customer_code: customerCode ?? null,
      channel: str(tx.channel) ?? str(authorization["channel"]) ?? null,
      paid_at: str(tx.paid_at) ?? null,
      subscription_code: input.subscriptionCode ?? null,
    });
    if (claimedHold) {
      console.error("paystack fulfill: payment for a suspended account held, refund due", {
        reference,
        userId: purchase.userId,
        amountMinor,
        currency,
        source: input.source,
        reportId: held.report_id,
      });
      // A renewal charge: stop the subscription that made it, as for a stale one.
      if (resolvedByPlanCode && txPlanCode) {
        const customerId = num(customer["id"]);
        try {
          const planId = num(txPlan["id"]) ?? (await fetchPaystackPlanId(txPlanCode));
          if (customerId && planId && !(await customerShared())) {
            await disableAllActiveSubscriptions(admin, { customerId, planId });
          }
        } catch (e) {
          console.warn("paystack fulfill: suspended account's subscription disable failed", e);
        }
      }
    }
    return { outcome: "rejected", reason: "account_suspended", userId: purchase.userId };
  }

  // ── The row this payment is applied to ───────────────────────────
  // Loaded (and, when there is none, created through ensure_premium_row) before
  // the stale guard and the claim, so both and the renewal decision see the
  // row the activation will update. Until 0011, ensure_premium_row gives a
  // creator who still holds Premium from the previous build the launch row:
  // their payment extends that year instead of starting a month from today.
  if (!existing) existing = await loadLiveSubscription(admin, purchase.userId);
  if (!existing) {
    const { error: ensureErr } = await admin.rpc("ensure_premium_row", {
      _user_id: purchase.userId,
    });
    if (ensureErr) throw ensureErr;
    existing = await loadLiveSubscription(admin, purchase.userId);
  }

  // ── Stale-subscription guard (plan-code charges only) ────────────
  if (resolvedByPlanCode && txPlanCode) {
    const stale = isStaleSubscriptionCharge({
      chargePlanCode: txPlanCode,
      charge: { plan: purchase.plan, billing: purchase.billing, currency },
      row: existing,
    });
    if (stale) {
      const claimed = await claim("stale_subscription", {
        plan: purchase.plan,
        billing: purchase.billing,
        plan_code: txPlanCode,
        row_plan_code: existing?.paystack_plan_code ?? null,
      });
      if (!claimed) return { outcome: "duplicate", userId: purchase.userId };
      console.warn("paystack fulfill: stale subscription charge, not applied", {
        reference,
        userId: purchase.userId,
        planCode: txPlanCode,
        rowPlanCode: existing?.paystack_plan_code ?? null,
      });
      // Best effort: stop that subscription. A refund, if due, is a manual step.
      // Both ids are required: without the plan id the customer filter alone
      // would also disable the subscription the account wants.
      const customerId = num(customer["id"]);
      try {
        const planId = num(txPlan["id"]) ?? (await fetchPaystackPlanId(txPlanCode));
        if (customerId && planId && !(await customerShared())) {
          await disableAllActiveSubscriptions(admin, { customerId, planId });
        } else {
          console.warn(
            "paystack fulfill: stale subscription left enabled (ids missing or customer shared)",
            { reference, customerId, planId },
          );
        }
      } catch (e) {
        console.warn("paystack fulfill: stale subscription disable failed", e);
      }
      return { outcome: "ignored", reason: "stale_subscription" };
    }
  }

  // ── Claim the reference (exactly once) ───────────────────────────
  const claimed = await claim("plan", { plan: purchase.plan, billing: purchase.billing });
  if (!claimed) return { outcome: "duplicate", userId: purchase.userId };

  // ── Activate; release the claim on any failure so a retry can succeed ──
  let granted: FulfillResult;
  try {
    const now = new Date();
    const channel = channelFromPaystack(str(tx.channel) ?? str(authorization["channel"]));
    const reusable = authorization["reusable"] === true;
    const terms = subscriptionTerms({
      planCode: txPlanCode ?? str(meta["plan_code"]),
      channel,
      reusable,
    });
    const target = { plan: purchase.plan, billing: purchase.billing };

    const activation = await activatePremium(admin, {
      userId: purchase.userId,
      plan: purchase.plan,
      billing: purchase.billing,
      currency,
      paymentMethod: "paystack",
      amountPaid: amountMinor / 100,
      amountMinor,
      reference,
      customerCode,
      subscriptionCode: input.subscriptionCode ?? null,
      emailToken: input.emailToken ?? null,
      channel,
      authorization: {
        code: str(authorization["authorization_code"]),
        reusable,
        brand: str(authorization["brand"]),
        last4: str(authorization["last4"]),
      },
      planCode: terms.planCode,
      autoRenew: terms.autoRenew,
      renewal: existing ? isRenewal(existing, target, now) : false,
      notBefore: notBeforeFor(existing, target, now),
    });

    // Paid with a card Paystack can charge again, through a checkout that
    // carried no plan: subscribe the card to the creators plan from the period
    // end, so the next period is charged automatically. Best effort: on any
    // failure the period simply counts down (and the subscription.create
    // webhook adopts a subscription whose handle failed to save here).
    let planCodeNow = terms.planCode;
    let autoRenew = terms.autoRenew;
    const authorizationCode = str(authorization["authorization_code"]) ?? null;
    if (
      cardSubscriptionWanted({ planCode: terms.planCode, channel, reusable, authorizationCode }) &&
      customerCode &&
      authorizationCode
    ) {
      try {
        const { planCode } = await getOrCreatePaystackPlan(admin, {
          plan: purchase.plan,
          billing: purchase.billing,
          currency,
        });
        const created = await subscribeCardFor(admin, {
          userId: purchase.userId,
          customerCode,
          planCode,
          authorizationCode,
          startAt: activation.periodEnd,
        });
        if (created) {
          planCodeNow = planCode;
          autoRenew = true;
          // Whatever billed before (even for the same plan) is replaced by this
          // one. A failure here is retried by the subscription.create webhook
          // for the new code, which disables every other live creators subscription.
          const prevCode = activation.previous.paystack_subscription_code;
          if (prevCode && prevCode !== created) {
            try {
              const token = await ensureEmailToken(admin, {
                user_id: purchase.userId,
                paystack_subscription_code: prevCode,
                paystack_email_token: activation.previous.paystack_email_token,
              });
              const r = token
                ? await disableSubscription(prevCode, token)
                : { ok: false, message: "no email token" };
              if (!r.ok) {
                console.warn("paystack fulfill: previous subscription disable failed", {
                  reference,
                  prevCode,
                  message: r.message,
                });
              }
            } catch (e) {
              console.warn("paystack fulfill: previous subscription disable failed", {
                reference,
                prevCode,
                error: e instanceof Error ? e.message : String(e),
              });
            }
          }
        }
      } catch (e) {
        console.warn("paystack fulfill: card subscription not created; the period counts down", {
          reference,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    // Backfill the subscription handle when the row does not yet describe
    // this plan's subscription (covers a dropped subscription.create).
    if (terms.planCode && reusable && !input.subscriptionCode) {
      const prev = activation.previous;
      const handleMissing =
        !prev.paystack_subscription_code || prev.paystack_plan_code !== terms.planCode;
      const customerId = num(customer["id"]);
      // Everything after the activation is best effort: a throw here would
      // release the claim and let a retry run the activation again.
      if (handleMissing && customerId) {
        try {
          if (await customerShared()) throw new Error("customer code shared; backfill skipped");
          const planId = num(txPlan["id"]) ?? (await fetchPaystackPlanId(terms.planCode));
          const found = planId ? await findActiveSubscription(admin, { customerId, planId }) : null;
          if (found) {
            await admin
              .from(TABLE)
              .update({
                paystack_subscription_code: found.subscriptionCode,
                paystack_email_token: found.emailToken,
                paystack_plan_code: terms.planCode,
                paystack_next_payment_date: found.nextPaymentDate,
                updated_at: new Date().toISOString(),
              })
              .eq("user_id", purchase.userId)
              .eq("environment", "live");
          }
        } catch (e) {
          console.warn("paystack fulfill: subscription handle backfill failed", e);
        }
      }
    }

    await retireSupersededSubscription(
      admin,
      { userId: purchase.userId, ...activation.previous },
      { planCode: planCodeNow },
    );

    granted = {
      outcome: "granted",
      purpose: "plan",
      userId: purchase.userId,
      detail: {
        plan: purchase.plan,
        billing: purchase.billing,
        periodEnd: activation.periodEnd.toISOString(),
        autoRenew,
      },
    };
  } catch (e) {
    await admin.from("payment_fulfillments").delete().eq("reference", reference);
    throw e;
  }

  // The SokoSauti directory listing follows the new period (best effort).
  await pushPremiumToDirectory(purchase.userId);
  return granted;
}

/**
 * subscribeCard plus recording the new handle on the row (auto_renew on).
 * Returns the new subscription code, or null when Paystack refused. A failed
 * row write throws so the caller logs it; subscription.create adopts it later.
 */
async function subscribeCardFor(
  admin: SupabaseClient,
  args: {
    userId: string;
    customerCode: string;
    planCode: string;
    authorizationCode: string;
    startAt: Date;
  },
): Promise<string | null> {
  const created = await subscribeCard({
    customerCode: args.customerCode,
    planCode: args.planCode,
    authorizationCode: args.authorizationCode,
    startAt: args.startAt,
  });
  if (!created) return null;
  const { error } = await admin
    .from(TABLE)
    .update({
      paystack_subscription_code: created.subscriptionCode,
      paystack_email_token: created.emailToken,
      paystack_plan_code: args.planCode,
      paystack_next_payment_date: created.nextPaymentDate,
      auto_renew: true,
      cancel_at_period_end: false,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", args.userId)
    .eq("environment", "live");
  if (error) throw error;
  return created.subscriptionCode;
}

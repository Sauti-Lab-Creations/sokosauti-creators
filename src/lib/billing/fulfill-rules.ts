// The pure decisions behind Premium fulfilment and event ownership, ported
// from SokoSauti's paystackFulfill.ts (pickMetadata … inferBilling) and kept
// free of server imports so they can be unit-tested. The ownership checks
// (isCreatorsMetadata, isCreatorsReference, matchCreatorsPlan) mirror the
// markers SokoSauti routes on: the merchant account is shared, and this app
// must never act on a SokoSauti plan, subscription or charge.
// See docs/premium-lifecycle.md.

import { planTier, type PaymentChannel } from "./plan-lifecycle";
import {
  LEGACY_PURPOSE,
  LEGACY_REFERENCE_PREFIX,
  METADATA_APP,
  PAYSTACK_INTERVAL,
  PAYSTACK_PLAN_PREFIX,
  PRICING,
  PURPOSE,
  REFERENCE_PREFIX,
  isCurrency,
  type Billing,
  type Currency,
  type Plan,
} from "./pricing";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** What a creators Paystack plan sells. */
export interface KnownPlan {
  plan: Plan;
  billing: Billing;
  currency: Currency;
  amountMinor: number;
}

/** The lifecycle columns these rules read (a subset of premium_subscriptions). */
export interface LifecycleRowFields {
  plan: string;
  billing_interval: string | null;
  auto_renew: boolean | null;
  paystack_plan_code: string | null;
  pending_plan: string | null;
  pending_billing: string | null;
  pending_effective_at: string | null;
  currency: string | null;
}

// ── Ownership markers ──────────────────────────────────────────────

/**
 * Checkout metadata this app wrote: `app: 'creators'`, purpose
 * 'creator_premium', or the pre-lifecycle purpose 'premium_subscription_1mo'.
 */
export function isCreatorsMetadata(meta: unknown): boolean {
  const m = obj(meta);
  return m["app"] === METADATA_APP || m["purpose"] === PURPOSE || m["purpose"] === LEGACY_PURPOSE;
}

/** A reference this app minted: SSC-… or the legacy ss_premium_…. */
export function isCreatorsReference(reference: unknown): boolean {
  const r = str(reference);
  return !!r && (r.startsWith(REFERENCE_PREFIX) || r.startsWith(LEGACY_REFERENCE_PREFIX));
}

/** A Paystack plan name that marks a creators plan. */
export function isCreatorsPlanName(name: unknown): boolean {
  const n = str(name);
  return !!n && n.trim().startsWith(PAYSTACK_PLAN_PREFIX);
}

/**
 * The PRICING cell a Paystack plan sells, but only when its name carries the
 * creators prefix: never on price alone, so a SokoSauti plan that happens to
 * cost the same is never claimed.
 */
export function matchCreatorsPlan(args: {
  name?: unknown;
  currency?: unknown;
  amount?: unknown;
  interval?: unknown;
}): KnownPlan | null {
  if (!isCreatorsPlanName(args.name)) return null;
  const currency = typeof args.currency === "string" ? args.currency.toUpperCase() : "";
  if (!isCurrency(currency)) return null;
  const amount = Math.round(Number(args.amount));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const interval = typeof args.interval === "string" ? args.interval.toLowerCase() : "";
  for (const billing of ["monthly", "yearly"] as Billing[]) {
    if (PAYSTACK_INTERVAL[billing] === interval && PRICING[currency].premium[billing] === amount) {
      return { plan: "premium", billing, currency, amountMinor: amount };
    }
  }
  return null;
}

// ── Fulfilment rules (ports) ──────────────────────────────────────

/**
 * Our own metadata wins when it names the buyer. Paystack's renewal charges
 * carry `{ invoice_action: 'create' }` (or 0 / ""), which is not empty but
 * says nothing about the account, so the fallback applies whenever `user_id`
 * is missing.
 */
export function pickMetadata(txMeta: unknown, fallbackMeta: unknown): Json {
  const own = obj(txMeta);
  if (str(own["user_id"])) return own;
  const fallback = obj(fallbackMeta);
  return Object.keys(fallback).length ? fallback : own;
}

/** What a payment must at least amount to, and in which currency. */
export function expectedPlanAmount(args: {
  plan: Plan;
  billing: Billing;
  currency: Currency;
  knownPlan: KnownPlan | null;
}): { amountMinor: number; currency: Currency } {
  if (args.knownPlan) {
    return { amountMinor: args.knownPlan.amountMinor, currency: args.knownPlan.currency };
  }
  return { amountMinor: PRICING[args.currency][args.plan][args.billing], currency: args.currency };
}

/**
 * A charge raised by a subscription the account no longer wants: its plan is
 * neither the row's current Paystack plan nor the scheduled target. A one-off
 * payer (mobile money, Pi, a card without a plan) has no subscription they
 * want at all, so a plan charge for anything but the plan they paid for is
 * stale even when the row carries no plan code. Otherwise a row without a
 * recorded plan code cannot be judged, and a row that fell to Free keeps its
 * plan code on purpose, so a late retry of that plan is not stale.
 */
export function isStaleSubscriptionCharge(args: {
  chargePlanCode: string;
  charge: { plan: Plan; billing: Billing; currency: Currency };
  row: Pick<
    LifecycleRowFields,
    | "plan"
    | "billing_interval"
    | "auto_renew"
    | "paystack_plan_code"
    | "pending_plan"
    | "pending_billing"
    | "currency"
  > | null;
}): boolean {
  const { row } = args;
  if (!row) return false;
  // The scheduled target is always wanted, whatever the row's own terms say
  // (a start-dated subscription whose handle was lost still charges for it).
  const pendingMatches =
    row.pending_plan === args.charge.plan &&
    (row.pending_billing ?? "monthly") === args.charge.billing &&
    (row.currency ?? "").toUpperCase() === args.charge.currency;
  if (pendingMatches) return false;
  const paidOneOff = row.plan !== "free" && !row.auto_renew;
  if (paidOneOff) {
    const samePlan =
      planTier(row.plan) === planTier(args.charge.plan) &&
      (row.billing_interval ?? "monthly") === args.charge.billing;
    if (!samePlan) return true;
  }
  if (!row.paystack_plan_code) return false;
  return row.paystack_plan_code !== args.chargePlanCode;
}

/**
 * Only a reusable card authorization on a Paystack plan renews by itself;
 * anything else counts down like mobile money, and then no plan code is kept.
 */
export function subscriptionTerms(args: {
  planCode: string | null;
  channel: PaymentChannel;
  reusable: boolean;
}): { autoRenew: boolean; planCode: string | null } {
  const autoRenew = !!args.planCode && args.channel === "card" && args.reusable;
  return { autoRenew, planCode: autoRenew ? args.planCode : null };
}

/**
 * Checkout carries no Paystack plan. When the buyer paid with a card Paystack
 * can charge again, the server subscribes that card to the plan for the next
 * period; anything else counts down.
 */
export function cardSubscriptionWanted(args: {
  planCode: string | null;
  channel: PaymentChannel;
  reusable: boolean;
  authorizationCode: string | null;
}): boolean {
  return !args.planCode && args.channel === "card" && args.reusable && !!args.authorizationCode;
}

/**
 * A start-dated subscription for a scheduled change can be debited hours
 * before the period end; the new period then starts at the scheduled date.
 */
export function notBeforeFor(
  row: Pick<LifecycleRowFields, "pending_plan" | "pending_billing" | "pending_effective_at"> | null,
  target: { plan: Plan; billing: Billing },
  now: Date,
): Date | null {
  if (!row || row.pending_plan !== target.plan || !row.pending_effective_at) return null;
  if ((row.pending_billing ?? "monthly") !== target.billing) return null;
  const at = new Date(row.pending_effective_at);
  return Number.isNaN(at.getTime()) || at.getTime() <= now.getTime() ? null : at;
}

/** Billing when the metadata has none: inferred from what was actually paid. */
export function inferBilling(amountMinor: number, currency: Currency, plan: Plan): Billing {
  return amountMinor >= PRICING[currency][plan].yearly ? "yearly" : "monthly";
}

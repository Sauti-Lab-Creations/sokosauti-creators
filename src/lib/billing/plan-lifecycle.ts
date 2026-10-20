// Plan lifecycle rules shared by the billing page and the server: which plan
// change is an upgrade or a downgrade, and how a paid period extends. Pure
// data and dates only, no imports with side effects, so both runtimes and the
// unit tests can use it. A port of SokoSauti's src/lib/plan-lifecycle.ts with
// the creators plan set (Free, Premium). See docs/premium-lifecycle.md.

import type { Billing, PlanKey } from "./pricing";

export type { PlanKey } from "./pricing";
export type PaymentChannel =
  "card" | "mobile_money" | "bank_transfer" | "bank" | "ussd" | "apple_pay" | "pi" | "other";

export const PLAN_KEYS: PlanKey[] = ["free", "premium"];

export const PLAN_DISPLAY_NAMES: Record<PlanKey, string> = {
  free: "Free",
  premium: "Premium",
};

const TIERS: Record<string, number> = {
  free: 0,
  premium: 1,
};

export function isPlanKey(v: unknown): v is PlanKey {
  return v === "free" || v === "premium";
}

/** Rank of a plan; unknown or missing plans rank with Free. */
export function planTier(plan: string | null | undefined): number {
  return plan ? (TIERS[plan] ?? 0) : 0;
}

export function planDisplayName(plan: string | null | undefined): string {
  if (!plan) return "Free";
  if (isPlanKey(plan)) return PLAN_DISPLAY_NAMES[plan];
  return planTier(plan) >= 1 ? "Premium" : "Free";
}

type Current = { plan: string | null | undefined; billing?: string | null };
type Target = { plan: PlanKey; billing?: Billing | null };

/**
 * A downgrade costs less from the next period on: a lower tier, or the same
 * tier billed monthly instead of yearly. It is scheduled for the period end.
 */
export function isDowngrade(current: Current, target: Target): boolean {
  const from = planTier(current.plan);
  const to = planTier(target.plan);
  if (to < from) return true;
  if (to === from && to > 0) {
    return current.billing === "yearly" && target.billing === "monthly";
  }
  return false;
}

/** An upgrade is paid for now: a higher tier, or the same tier moving to yearly. */
export function isUpgrade(current: Current, target: Target): boolean {
  const from = planTier(current.plan);
  const to = planTier(target.plan);
  if (target.plan === "free") return false;
  if (to > from) return true;
  if (to === from) {
    return current.billing !== "yearly" && target.billing === "yearly";
  }
  return false;
}

/** The end of the paid period: current_period_end, else the legacy expires_at. */
export function periodEnd(row: {
  current_period_end?: string | null;
  expires_at?: string | null;
}): Date | null {
  const raw = row.current_period_end ?? row.expires_at ?? null;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** One billing cycle later, in UTC. */
export function addCycle(start: Date, billing: Billing): Date {
  const d = new Date(start);
  if (billing === "yearly") d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

/**
 * Where the next paid period runs. A renewal of the same plan while the
 * current period is still running extends it from its end, so paying early
 * never shortens what was already paid for; anything else starts now.
 */
export function nextPeriodEnd(args: {
  now: Date;
  billing: Billing;
  currentEnd: Date | null;
  renewal: boolean;
}): { start: Date; end: Date } {
  const { now, billing, currentEnd, renewal } = args;
  const start = renewal && currentEnd && currentEnd.getTime() > now.getTime() ? currentEnd : now;
  return { start: new Date(start), end: addCycle(start, billing) };
}

/**
 * Whether a payment for `target` extends the row's current paid period: same
 * plan, period still running. Billing is deliberately ignored so that a
 * monthly → yearly switch starts at the current period end instead of
 * forfeiting the days already paid for.
 */
export function isRenewal(
  row: {
    plan: string | null | undefined;
    billing_interval?: string | null;
    current_period_end?: string | null;
    expires_at?: string | null;
  },
  target: { plan: PlanKey; billing: Billing },
  now: Date,
): boolean {
  const tier = planTier(target.plan);
  if (tier === 0 || planTier(row.plan) !== tier) return false;
  const end = periodEnd(row);
  return !!end && end.getTime() > now.getTime();
}

/** How long after Premium ended the billing page still offers to renew it (premium-status.ts). */
export const ENDED_NOTICE_DAYS = 14;
const DAY_MS = 86_400_000;

/**
 * A payment that renews Premium rather than starting it: the row is on
 * Premium (running, in its renewal window or grace, or moving to Free), or
 * its Premium ended within the notice window. Only a start is held to the
 * directory profile rules (listing-readiness.ts); a renewal never is.
 */
export function renewsPremium(
  row: {
    plan: string | null | undefined;
    previous_plan: string | null | undefined;
    previous_plan_ended_at: string | null | undefined;
  } | null,
  now: Date,
): boolean {
  if (!row) return false;
  if (row.plan === "premium") return true;
  if (row.previous_plan !== "premium" || !row.previous_plan_ended_at) return false;
  const ended = new Date(row.previous_plan_ended_at).getTime();
  return Number.isFinite(ended) && now.getTime() - ended <= ENDED_NOTICE_DAYS * DAY_MS;
}

/** Normalises Paystack's channel strings to the values stored in payment_channel. */
export function channelFromPaystack(channel: string | null | undefined): PaymentChannel {
  switch ((channel ?? "").toLowerCase()) {
    case "card":
      return "card";
    case "mobile_money":
      return "mobile_money";
    case "bank_transfer":
      return "bank_transfer";
    case "bank":
      return "bank";
    case "ussd":
      return "ussd";
    case "apple_pay":
      return "apple_pay";
    default:
      return "other";
  }
}

/** Whole days from `now` to `end`, never negative. */
export function daysUntil(end: Date, now: Date): number {
  return Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 86_400_000));
}

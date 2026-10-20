// What the billing page says about a Premium row: the status card's line and
// actions, each plan card's badge and button, and the one line about renewals.
// Pure data and dates only (no React, no server imports), so the page, the
// settings summary and the unit tests read the same rules. A port of the
// describeStatus / describeCard rules in SokoSauti's Subscription page for the
// creators plan set (Free, Premium). See docs/premium-lifecycle.md.

import type { PremiumRow } from "@/lib/billing.functions";
import { CURRENCY_CHANNELS, paymentMethodLabel } from "@/lib/billing/payment-methods";
import {
  CURRENCIES,
  PI_PREMIUM_MONTHLY,
  PRICING,
  type Billing,
  type Currency,
  type PlanKey,
} from "@/lib/billing/pricing";
import {
  ENDED_NOTICE_DAYS,
  daysUntil,
  isDowngrade,
  isUpgrade,
  periodEnd,
} from "@/lib/billing/plan-lifecycle";

export type { PremiumRow };

export const GRACE_DAYS = 7;
/** The same window renewsPremium uses, so the page offers Renew exactly when the gate is skipped. */
export { ENDED_NOTICE_DAYS };
export const RENEW_SOON_DAYS = 5;
const DAY_MS = 86_400_000;

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/** "17 Oct 2026": every date on the billing page, day first as the market reads it. */
export function formatPlanDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

/** "KES 650", "$5", "$4.50": whole amounts without decimals. */
export function formatMoney(currency: Currency, amountMajor: number): string {
  const decimals = Number.isInteger(amountMajor) ? 0 : 2;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amountMajor);
  } catch {
    return `${currency} ${amountMajor.toLocaleString("en-US")}`;
  }
}

/** A price from the table (minor units). */
export function money(currency: Currency, minor: number): string {
  return formatMoney(currency, minor / 100);
}

export function cardLabel(
  row: Pick<PremiumRow, "paystack_card_brand" | "paystack_card_last4">,
): string | null {
  if (!row.paystack_card_last4) return null;
  const brand = row.paystack_card_brand
    ? row.paystack_card_brand.replace(/^\w/, (c) => c.toUpperCase())
    : "Card";
  return `${brand} •••• ${row.paystack_card_last4}`;
}

/** The currency the row was paid in, when Paystack charges in it (a Pi row reads 'PI'). */
export function rowCurrency(row: Pick<PremiumRow, "currency"> | null | undefined): Currency | null {
  const c = row?.currency?.toUpperCase();
  return c && (CURRENCIES as string[]).includes(c) ? (c as Currency) : null;
}

export function rowBilling(row: Pick<PremiumRow, "billing_interval"> | null | undefined): Billing {
  return row?.billing_interval === "yearly" ? "yearly" : "monthly";
}

const cycleWord = (billing: Billing) => (billing === "yearly" ? "year" : "month");
const plural = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
const joinList = (items: string[]) =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** How the row was paid, for the line under the plan name: "Yearly · Launch gift". */
export function paidWithLabel(row: PremiumRow): string {
  const billing = rowBilling(row) === "yearly" ? "Yearly" : "Monthly";
  let method: string | null = null;
  if (row.payment_method === "promo") method = "Launch gift";
  else if (row.payment_method === "pi_network") method = "Pi";
  else if (row.payment_method === "paystack") {
    const currency = rowCurrency(row) ?? "KES";
    if (row.payment_channel === "card")
      method = cardLabel(row) ?? paymentMethodLabel("card", currency);
    else if (row.payment_channel === "mobile_money")
      method = paymentMethodLabel("mobile_money", currency);
    else if (row.payment_channel === "bank_transfer") method = "Bank transfer";
    else if (row.payment_channel === "apple_pay")
      method = paymentMethodLabel("apple_pay", currency);
  }
  return method ? `${billing} · ${method}` : billing;
}

/**
 * The one thing a buyer must know before checkout: a card renews by itself,
 * every other method the currency offers pays once and counts down. Built
 * from the same channel table the server sends to Paystack.
 */
export function renewalNote(currency: Currency, billing: Billing): string {
  const card = `Pay by card and Premium renews every ${cycleWord(billing)} until you cancel.`;
  const others = CURRENCY_CHANNELS[currency]
    .filter((m) => m !== "card")
    .map((m, i) => {
      const label = paymentMethodLabel(m, currency);
      return i > 0 && label.startsWith("Bank") ? `b${label.slice(1)}` : label;
    });
  return others.length ? `${card} ${joinList(others)} payments are one-off and count down.` : card;
}

/* ------------------------------------------------------------------ */
/* Scheduled change                                                    */
/* ------------------------------------------------------------------ */

export interface PendingChange {
  plan: PlanKey;
  billing: Billing | null;
  effectiveAt: Date;
  /** True when a saved card will be charged for the target at the effective date. */
  autoCharge: boolean;
}

/**
 * The change scheduled for the period end, if any. A row cancelled without a
 * target (Paystack's manage page before the event filled pending_plan) reads
 * as a move to Free.
 */
export function pendingChangeOf(row: PremiumRow): PendingChange | null {
  const end = periodEnd(row);
  if (row.pending_plan === "free" || row.pending_plan === "premium") {
    const effective = row.pending_effective_at ? new Date(row.pending_effective_at) : end;
    if (!effective || Number.isNaN(effective.getTime())) return null;
    const paidTarget = row.pending_plan === "premium";
    return {
      plan: row.pending_plan,
      billing: paidTarget ? (row.pending_billing === "yearly" ? "yearly" : "monthly") : null,
      effectiveAt: effective,
      autoCharge: paidTarget && !!row.auto_renew,
    };
  }
  if (row.cancel_at_period_end && row.plan === "premium" && end) {
    return { plan: "free", billing: null, effectiveAt: end, autoCharge: false };
  }
  return null;
}

/**
 * Whether the server still accepts an undo of the scheduled change: a Premium
 * row before its period end, or after it while Paystack may still charge the
 * card (the grace window). A move made in the grace window stops the card, so
 * it goes through within the hour and can no longer be undone.
 */
export function canUndoPending(row: PremiumRow, now: Date): boolean {
  const end = periodEnd(row);
  if (row.plan !== "premium" || !end) return false;
  return end.getTime() > now.getTime() || (row.status === "active" && !!row.auto_renew);
}

/* ------------------------------------------------------------------ */
/* Status card                                                         */
/* ------------------------------------------------------------------ */

export type StatusAction =
  | {
      kind: "manage" | "updateCard" | "cancelPending" | "pi";
      label: string;
      primary?: boolean;
    }
  | { kind: "renew" | "payPending"; label: string; billing: Billing; primary?: boolean };

export interface StatusInfo {
  line: string;
  tone: "neutral" | "warning";
  actions: StatusAction[];
}

/**
 * Renew by Paystack checkout on the row's own period (a launch gift renews
 * yearly, an ended row whose period is gone monthly), priced in the currency
 * the page charges in: "Renew · KES 650 / month".
 */
function renewAction(row: PremiumRow, currency: Currency, primary?: boolean): StatusAction {
  const billing = rowBilling(row);
  return {
    kind: "renew",
    label: `Renew · ${money(currency, PRICING[currency].premium[billing])} / ${cycleWord(billing)}`,
    billing,
    ...(primary === undefined ? {} : { primary }),
  };
}

/**
 * The status card. `fallback` is the currency the page charges in: it prices
 * the Renew button, and a card charge when the row's own currency is unknown.
 */
export function describeStatus(row: PremiumRow | null, now: Date, fallback: Currency): StatusInfo {
  const fmt = formatPlanDate;
  if (!row || row.plan !== "premium") {
    const actions: StatusAction[] = [];
    if (row?.pending_plan === "premium") {
      actions.push({
        kind: "payPending",
        label: "Continue on Premium: pay now",
        billing: row.pending_billing === "yearly" ? "yearly" : "monthly",
        primary: true,
      });
    }
    const endedAt = row?.previous_plan_ended_at ? new Date(row.previous_plan_ended_at) : null;
    const recent =
      !!endedAt &&
      !Number.isNaN(endedAt.getTime()) &&
      now.getTime() - endedAt.getTime() <= ENDED_NOTICE_DAYS * DAY_MS;
    if (row?.previous_plan === "premium" && endedAt && recent) {
      if (row.payment_failed_at) {
        return {
          tone: "warning",
          line: `Your card was declined on ${fmt(row.payment_failed_at)} and your Premium ended on ${fmt(endedAt)}. Update your card or renew.`,
          actions: [
            { kind: "updateCard", label: "Update card", primary: true },
            renewAction(row, fallback),
            ...actions,
          ],
        };
      }
      return {
        tone: "neutral",
        line: `Your Premium ended on ${fmt(endedAt)}`,
        actions: [renewAction(row, fallback, actions.length === 0), ...actions],
      };
    }
    return {
      tone: "neutral",
      line: "Upgrade for the blue tick, brand collabs and a booking link.",
      actions,
    };
  }

  const end = periodEnd(row);
  const card = cardLabel(row);
  const currentBilling = rowBilling(row);

  // A scheduled change comes first: a declined charge then belongs to the
  // scheduled target (or to a subscription already retired).
  const pending = pendingChangeOf(row);
  if (pending && !canUndoPending(row, now)) {
    // Confirmed after the period end without a card to charge: the account
    // moves to Free within the hour and there is nothing left to undo.
    const ended = end ? `ended on ${fmt(end)}` : "has ended";
    return {
      tone: "neutral",
      line:
        pending.plan === "free"
          ? `Your Premium ${ended}. You're moving to Free.`
          : `Your ${currentBilling} Premium ${ended}. You're moving to Free, then you can pay for ${pending.billing ?? "monthly"} here.`,
      actions: [],
    };
  }
  if (pending) {
    const date = fmt(pending.effectiveAt);
    if (pending.plan === "free") {
      return {
        tone: "neutral",
        line: `Ends on ${date}, then Free`,
        actions: [{ kind: "cancelPending", label: "Keep Premium", primary: true }],
      };
    }
    const target = pending.billing ?? "monthly";
    if (pending.autoCharge) {
      if (row.payment_failed_at) {
        return {
          tone: "warning",
          line: `We couldn't charge ${card ?? "your card"} for ${target} Premium. Update your card by ${date}, or you move to Free then.`,
          actions: [
            { kind: "updateCard", label: "Update card", primary: true },
            { kind: "cancelPending", label: `Keep ${currentBilling}` },
          ],
        };
      }
      // The card is charged in the currency it was charged in before, whatever the page shows.
      const currency = rowCurrency(row) ?? fallback;
      return {
        tone: "neutral",
        line: `Switching to ${target} on ${date} · ${money(currency, PRICING[currency].premium[target])} will be charged to ${card ?? "your card"}`,
        actions: [{ kind: "cancelPending", label: `Keep ${currentBilling}`, primary: true }],
      };
    }
    return {
      tone: "neutral",
      line: `Your ${currentBilling} Premium ends on ${date}. Pay for ${target} then to continue.`,
      actions: [{ kind: "cancelPending", label: "Undo" }],
    };
  }

  if (row.payment_failed_at || row.status === "past_due") {
    return {
      tone: "warning",
      line: `Your last payment failed. Update your card${end ? ` by ${fmt(end)}` : ""} to keep Premium.`,
      actions: [{ kind: "updateCard", label: "Update card", primary: true }],
    };
  }

  if (row.auto_renew && !row.cancel_at_period_end) {
    if (end && end.getTime() < now.getTime()) {
      const grace = new Date(end.getTime() + GRACE_DAYS * DAY_MS);
      return {
        tone: "neutral",
        line: `Your period ended on ${fmt(end)} and Paystack is about to charge ${card ?? "your card"}. If it's declined, or nothing arrives by ${fmt(grace)}, you move to Free.`,
        actions: [{ kind: "updateCard", label: "Update card", primary: true }],
      };
    }
    return {
      tone: "neutral",
      line: `Renews automatically${end ? ` on ${fmt(end)}` : ""}${card ? ` · ${card}` : ""}`,
      actions: row.paystack_subscription_code ? [{ kind: "manage", label: "Manage card" }] : [],
    };
  }

  if (end) {
    const days = daysUntil(end, now);
    // daysUntil rounds up, so the last day would read "1 day" until the minute it ends.
    const ended = end.getTime() <= now.getTime();
    const endsToday = !ended && fmt(end) === fmt(now);
    const soon = days <= RENEW_SOON_DAYS;
    return {
      tone: "neutral",
      line: ended
        ? `Ended on ${fmt(end)}`
        : `Active until ${fmt(end)} · ${endsToday ? "ends today" : `${plural(days, "day")} left`}`,
      // A Pi payer renews in the Pi tab first, and can switch to card or M-Pesa.
      actions:
        row.payment_method === "pi_network"
          ? [
              {
                kind: "pi",
                label: `Renew with Pi · ${PI_PREMIUM_MONTHLY} π / month`,
                primary: soon,
              },
              renewAction(row, fallback),
            ]
          : [renewAction(row, fallback, soon)],
    };
  }
  return { tone: "neutral", line: "Premium · active", actions: [] };
}

/* ------------------------------------------------------------------ */
/* Plan cards                                                          */
/* ------------------------------------------------------------------ */

export type CardAction =
  | { kind: "upgrade"; billing: Billing }
  | { kind: "downgrade"; plan: PlanKey; billing: Billing | null }
  | { kind: "cancelPending" };

export interface CardState {
  badge?: { label: string; sub?: string };
  cta?: { label: string; variant: "default" | "outline"; disabled?: boolean; action?: CardAction };
  note?: string;
}

export function describeCard(
  key: PlanKey,
  row: PremiumRow | null,
  billing: Billing,
  now: Date = new Date(),
): CardState {
  const fmt = formatPlanDate;
  const isPremium = row?.plan === "premium";
  const currentBilling = rowBilling(row);
  const current = { plan: isPremium ? "premium" : "free", billing: currentBilling };
  const pending = row ? pendingChangeOf(row) : null;

  // A Free row's scheduled target is paid for from the status card; its cards
  // read as for any Free account.
  if (
    row &&
    isPremium &&
    pending &&
    pending.plan === key &&
    (key === "free" || pending.billing === billing)
  ) {
    // Too late to undo: the date only (the status card says what happens).
    if (!canUndoPending(row, now)) {
      return { badge: { label: `Scheduled · from ${fmt(pending.effectiveAt)}` } };
    }
    return {
      badge: { label: `Scheduled · from ${fmt(pending.effectiveAt)}` },
      cta: {
        label: row.auto_renew
          ? key === "free"
            ? "Keep Premium"
            : `Keep ${currentBilling}`
          : "Undo",
        variant: "outline",
        action: { kind: "cancelPending" },
      },
    };
  }

  if ((key === "premium") === isPremium) {
    if (key === "free" || billing === currentBilling) {
      return {
        badge: { label: "Current plan" },
        cta: { label: "Your current plan", variant: "outline", disabled: true },
      };
    }
    // The other billing of Premium: one card, one switch. Only a card that
    // renews by itself is charged the listed price.
    const paid = rowCurrency(row);
    const sub =
      row?.auto_renew && paid
        ? `Renews at ${money(paid, PRICING[paid].premium[currentBilling])}/${cycleWord(currentBilling)}`
        : undefined;
    return billing === "yearly"
      ? {
          badge: { label: "Current plan", sub },
          cta: {
            label: "Switch to yearly",
            variant: "default",
            action: { kind: "upgrade", billing: "yearly" },
          },
        }
      : {
          badge: { label: "Current plan", sub },
          cta: {
            label: "Switch to monthly at period end",
            variant: "outline",
            action: { kind: "downgrade", plan: "premium", billing: "monthly" },
          },
        };
  }

  const target = key === "free" ? { plan: key, billing: null } : { plan: key, billing };
  if (key === "premium" && isUpgrade(current, target)) {
    return {
      cta: {
        label: "Upgrade to Premium",
        variant: "default",
        action: { kind: "upgrade", billing },
      },
    };
  }
  if (isDowngrade(current, target)) {
    // A one-off payer has nothing to cancel: the plan simply ends.
    if (row && !row.auto_renew && !pending) {
      const end = periodEnd(row);
      return { note: `Your Premium ends on ${end ? fmt(end) : "the period end"} unless you renew` };
    }
    return {
      cta: {
        label: "Move to Free at period end",
        variant: "outline",
        action: { kind: "downgrade", plan: "free", billing: null },
      },
    };
  }
  return {};
}

/* ------------------------------------------------------------------ */
/* Downgrade dialog                                                    */
/* ------------------------------------------------------------------ */

export type DowngradeTarget = { plan: PlanKey; billing: Billing | null };

/** What Premium switches on, and so what a move to Free switches off. */
export const PREMIUM_FEATURES = [
  "Your blue tick",
  "Brand collab briefs and the Collabs tab",
  "Your booking link",
  "Your SokoSauti directory listing",
];

export interface DowngradeCopy {
  title: string;
  body: string;
  /** True when the account lands on Free (nothing will be charged for the target). */
  landsOnFree: boolean;
  /** Inside the grace window the period end has passed; the change applies at once. */
  immediate: boolean;
}

export function describeDowngrade(
  target: DowngradeTarget,
  row: PremiumRow,
  currency: Currency,
  now: Date,
): DowngradeCopy {
  const end = periodEnd(row);
  const date = end ? formatPlanDate(end) : "the end of your period";
  const immediate = !!end && end.getTime() <= now.getTime();
  // Mirrors the server: it subscribes the card only when the row's currency is
  // one Paystack charges in and a customer exists (a Pi activation keeps the
  // old card's digits but sets currency 'PI').
  const paidCurrency = rowCurrency(row);
  const cardOnFile =
    !!row.paystack_card_last4 && !!row.paystack_customer_code && paidCurrency !== null;
  const lead = immediate ? "As soon as you confirm," : `On ${date}`;

  if (target.plan === "free") {
    return {
      title: immediate ? "Move to Free now" : `Move to Free on ${date}`,
      body: `${lead} your account moves to Free.`,
      landsOnFree: true,
      immediate,
    };
  }
  const billing = target.billing ?? "monthly";
  const price = money(paidCurrency ?? currency, PRICING[paidCurrency ?? currency].premium[billing]);
  return {
    title: immediate ? `Switch to ${billing} now` : `Switch to ${billing} on ${date}`,
    body: cardOnFile
      ? `${lead} we'll charge ${price} to ${cardLabel(row) ?? "your card"} and switch you to ${billing}.${immediate ? "" : " Until then nothing changes."}`
      : `${lead} your account moves to Free until you pay for ${billing} Premium (${price}). You'll find a Continue on Premium button here.`,
    landsOnFree: !cardOnFile,
    immediate,
  };
}

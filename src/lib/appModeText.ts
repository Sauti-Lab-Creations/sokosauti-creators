import type { PremiumRow } from "@/components/billing/premium-status";
import { formatPlanDate, pendingChangeOf } from "@/components/billing/premium-status";
import { ENDED_NOTICE_DAYS, periodEnd } from "@/lib/billing/plan-lifecycle";

/**
 * Wording that differs in the Android app under Play Billing
 * (`APP_PURCHASES = "play_billing"`, src/lib/appPurchases.ts): the same facts
 * with no "upgrade", "update your card", "renew" call to action, "pay" or
 * pointer to a website. On the web, and in the app while it takes payments
 * like the web ("web_checkout", today), callers keep the web's wording and
 * never call these helpers.
 */

const DAY_MS = 86_400_000;

export interface AppModeStatus {
  tone: "neutral" | "warning";
  line: string;
}

/**
 * The read-only Premium status in the app: plan name and dates, nothing to
 * press. `describeStatus` (premium-status.ts) keeps the web's status card.
 */
export function appModeStatus(row: PremiumRow | null, now: Date): AppModeStatus {
  const fmt = formatPlanDate;
  if (!row || row.plan !== "premium") {
    const endedAt = row?.previous_plan_ended_at ? new Date(row.previous_plan_ended_at) : null;
    const recent =
      !!endedAt &&
      !Number.isNaN(endedAt.getTime()) &&
      now.getTime() - endedAt.getTime() <= ENDED_NOTICE_DAYS * DAY_MS;
    if (row?.previous_plan === "premium" && endedAt && recent) {
      if (row.payment_failed_at) {
        return {
          tone: "warning",
          line: `Your card was declined on ${fmt(row.payment_failed_at)}, so your Premium ended on ${fmt(endedAt)}.`,
        };
      }
      return { tone: "neutral", line: `Your Premium ended on ${fmt(endedAt)}.` };
    }
    return { tone: "neutral", line: "You're on the Free plan." };
  }

  const end = periodEnd(row);
  const pending = pendingChangeOf(row);
  if (pending) {
    const date = fmt(pending.effectiveAt);
    if (pending.plan === "free") {
      return { tone: "neutral", line: `Premium ends on ${date}, then you move to Free.` };
    }
    return {
      tone: "neutral",
      line: `Your Premium changes to ${pending.billing ?? "monthly"} billing on ${date}.`,
    };
  }
  if (row.payment_failed_at || row.status === "past_due") {
    return { tone: "warning", line: "Your last payment failed." };
  }
  if (end) {
    if (row.auto_renew && !row.cancel_at_period_end) {
      return {
        tone: "neutral",
        line:
          end.getTime() < now.getTime()
            ? `Your Premium period ended on ${fmt(end)}.`
            : `Premium renews on ${fmt(end)}.`,
      };
    }
    return { tone: "neutral", line: `Premium is active until ${fmt(end)}.` };
  }
  return { tone: "neutral", line: "Premium is active." };
}

/** Collabs for a Free account, in the app under Play Billing: no plan to buy, so no card to show. */
export const APP_COLLABS_NOT_AVAILABLE = "Collabs aren't available on your account yet.";

/** Sign-up in the app under Play Billing is a button to the web: this is the line beside it. */
export const APP_SIGNUP_NOTE =
  "Opens in your browser. Come back here and sign in when you're done.";

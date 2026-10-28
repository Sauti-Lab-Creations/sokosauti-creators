// Money semantics for the Collabs screen: which amount a booking may show, in
// which currency, and how the money card adds them up. Pure.
//
// The rules exist because the merged booking carries numbers that look like
// money but are not safe to show (see the field notes on each helper):
//  - `b.currency` is always "USD" (asBookings forces it); the real deal currency
//    is `b.deal_currency`.
//  - `b.payout.amount`/`currency` are only a matched pair after a
//    `payout.updated` push that carried `amount_minor` and `currency`.

import type { EscrowStateRow } from "@/hooks/use-escrow-state";
import { orderedCurrencyLines, sumByCurrency, currencyCode } from "./format";
import type { Booking } from "./model";
import type { CollabItem, Stage } from "./stage";

export type Amount = { amount: number; currency: string };
export type CurrencyLine = { currency: string; sum: number; count: number };

/** The stored webhook body: flat deliveries, or older ones wrapped in `payload`. */
export function body(s: EscrowStateRow | null | undefined): Record<string, unknown> | null {
  const raw = s?.raw;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const inner = r.payload;
  if (inner && typeof inner === "object" && !Array.isArray(inner)) {
    return inner as Record<string, unknown>;
  }
  return r;
}

/** The event name of the latest stored delivery ("escrow.funded", …). */
export function eventOf(s: EscrowStateRow | null | undefined): string | null {
  const raw = s?.raw;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const e = (raw as Record<string, unknown>).event;
  return typeof e === "string" ? e : null;
}

/** The agreed deal in the booking's own currency; null when either is missing. */
export function dealOf(b: Booking): Amount | null {
  const amount =
    b.agreed_amount != null && Number.isFinite(b.agreed_amount)
      ? b.agreed_amount
      : b.budget > 0
        ? b.budget
        : null;
  return amount != null && amount > 0 && b.deal_currency
    ? { amount, currency: b.deal_currency }
    : null;
}

const TRANSFER_STATUSES = ["processing", "otp_required", "paid", "failed", "reversed"];

/**
 * The actual transfer to the creator's payout account. Only the payout
 * statuses that SokoSauti pushes together with `amount_minor` and `currency`
 * carry a trustworthy pair; anything else is null.
 */
export function transferOf(b: Booking): Amount | null {
  const p = b.payout;
  if (!p || !TRANSFER_STATUSES.includes(p.status)) return null;
  const amount = Number(p.amount);
  const currency = currencyCode(p.currency);
  return p.amount != null &&
    Number.isFinite(amount) &&
    amount > 0 &&
    currency &&
    /^[A-Z]{3}$/.test(currency)
    ? { amount, currency }
    : null;
}

const SHARE_STAGES: Stage[] = ["ready", "changes", "in_review", "approved_releasing"];

/**
 * The creator's share (after the 5% fee), only where SokoSauti sent it: the
 * `creator_payout_usd` of an `escrow.funded` delivery for a USD deal. Never
 * computed locally.
 */
export function shareOf(
  b: Booking,
  s: EscrowStateRow | null | undefined,
  stage: Stage,
): Amount | null {
  if (!SHARE_STAGES.includes(stage)) return null;
  if (eventOf(s) !== "escrow.funded") return null;
  const usd = Number(body(s)?.creator_payout_usd);
  return Number.isFinite(usd) && usd > 0 && b.deal_currency === "USD"
    ? { amount: usd, currency: "USD" }
    : null;
}

export type Bucket = "paid" | "held" | "on_the_way" | "blocked";

/** Each stage feeds at most one money bucket, so no booking is ever counted twice. */
export const BUCKET_OF: Record<Stage, Bucket | null> = {
  paid: "paid",
  ready: "held",
  changes: "held",
  in_review: "held",
  approved_releasing: "held",
  queued: "on_the_way",
  sending: "on_the_way",
  delayed: "on_the_way",
  payout_other: "on_the_way",
  payout_preparing: "on_the_way",
  needs_account: "blocked",
  needs_account_check: "blocked",
  returned: "blocked",
  invite: null,
  invite_expired: null,
  blocked_no_account: null,
  awaiting_funding: null,
  checking: null,
  released: null,
  declined: null,
  refunded: null,
  cancelled: null,
  ended_unfunded: null,
  completed_legacy: null,
};

export type MoneySummary = {
  paid: { lines: CurrencyLine[]; known: number; unknown: number };
  held: { count: number; lines: CurrencyLine[]; inTodo: number };
  /** `lines` is null unless every collab on the way has a known transfer. */
  onTheWay: { count: number; lines: CurrencyLine[] | null };
  blocked: { needsAccount: CollabItem[]; needsAccountCheck: number; returned: number };
  anyMoneyStage: boolean;
};

/** The money card's totals. Sums run per currency and never convert. */
export function moneySummary(items: readonly CollabItem[]): MoneySummary {
  const paid: Array<Amount | null> = [];
  const held: Array<Amount | null> = [];
  const way: Array<Amount | null> = [];
  const needsAccount: CollabItem[] = [];
  let inTodo = 0;
  let needsAccountCheck = 0;
  let returned = 0;

  for (const item of items) {
    const bucket = BUCKET_OF[item.stage];
    if (!bucket) continue;
    switch (bucket) {
      case "paid":
        paid.push(transferOf(item.b));
        break;
      case "held":
        held.push(dealOf(item.b));
        if (item.stage === "ready" || item.stage === "changes") inTodo += 1;
        break;
      case "on_the_way":
        way.push(transferOf(item.b));
        break;
      case "blocked":
        if (item.stage === "needs_account") needsAccount.push(item);
        else if (item.stage === "returned") returned += 1;
        else needsAccountCheck += 1;
        break;
    }
  }

  const paidKnown = paid.filter((x): x is Amount => x != null);
  const wayKnown = way.filter((x): x is Amount => x != null);
  return {
    paid: {
      lines: orderedCurrencyLines(sumByCurrency(paidKnown)),
      known: paidKnown.length,
      unknown: paid.length - paidKnown.length,
    },
    held: {
      count: held.length,
      lines: orderedCurrencyLines(sumByCurrency(held)),
      inTodo,
    },
    onTheWay: {
      count: way.length,
      lines:
        way.length > 0 && wayKnown.length === way.length
          ? orderedCurrencyLines(sumByCurrency(wayKnown))
          : null,
    },
    blocked: { needsAccount, needsAccountCheck, returned },
    anyMoneyStage:
      paid.length + held.length + way.length + needsAccount.length + needsAccountCheck + returned >
      0,
  };
}

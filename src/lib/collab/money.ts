// Money semantics for the Collabs screen: which amount a booking may show, in
// which currency, and how the money card adds them up. Pure.
//
// The rules exist because the merged booking carries numbers that look like
// money but are not safe to show (see the field notes on each helper):
//  - `b.currency` is always "USD" (asBookings forces it); the real deal currency
//    is `b.deal_currency`.
//  - `b.payout.amount`/`currency` are only a matched pair after a
//    `payout.updated` push that carried `amount_minor` and `currency`.
//  - A fiat `escrow.released` push sends `creator_payout_pi: 0`, and the
//    brand-side escrow sync re-push sends Pi numbers even for fiat escrows.

import { isPiRail } from "@/components/collab/escrow";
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

type RelayFlat = Booking & {
  escrow_amount_pi?: unknown;
  creator_payout_pi?: unknown;
  escrow_status?: unknown;
};

const positive = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The relay's flat Pi numbers (`escrow_amount_pi`, `creator_payout_pi`); Paystack escrows send 0. */
const relayPiAmount = (b: Booking) => positive((b as RelayFlat).escrow_amount_pi);
const relayPiPayout = (b: Booking) => positive((b as RelayFlat).creator_payout_pi);

/** The escrow once held money (funded, released or refunded), by the relay's own status. */
function relayEscrowFunded(b: Booking): boolean {
  const status = (b as RelayFlat).escrow_status;
  return (
    typeof status === "string" &&
    ["funded", "release_pending", "released", "refunded"].includes(status)
  );
}

/**
 * Pi or money. The webhook stores a Pi push's `network` ("testnet"/"mainnet")
 * as its rail, which `railOf` reads as fiat; treat those as Pi here, but only
 * with a Pi amount behind them: the brand-side escrow sync also sends
 * `network` (and `amount_pi: 0`) for escrows funded with money.
 *
 * With no webhook rail (the Pi `escrow.funded` push never stored), a funded
 * escrow whose relay row carries Pi numbers is Pi: `normaliseEscrow` reads
 * every USD booking as fiat. An unfunded escrow is never read as Pi this way:
 * SokoSauti quotes Pi for display only, and only Paystack can fund a campaign.
 */
export function displayRail(b: Booking, s: EscrowStateRow | null | undefined): "pi" | "fiat" {
  const r = (s?.rail ?? "").trim().toLowerCase();
  if (r === "pi") return "pi";
  if (r === "testnet" || r === "mainnet") {
    return Number(s?.amount) > 0 || relayPiAmount(b) != null ? "pi" : "fiat";
  }
  if (r) return "fiat";
  if (relayEscrowFunded(b) && (relayPiAmount(b) != null || relayPiPayout(b) != null)) return "pi";
  return isPiRail(b.escrow) ? "pi" : "fiat";
}

/** The Pi network a Pi collab ran on, when known. */
export function piNetwork(
  b: Booking,
  s: EscrowStateRow | null | undefined,
): "testnet" | "mainnet" | null {
  if (b.escrow?.network) return b.escrow.network;
  const r = (s?.rail ?? "").trim().toLowerCase();
  return r === "testnet" || r === "mainnet" ? r : null;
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

const SHARE_STAGES: Stage[] = [
  "ready",
  "changes",
  "in_review",
  "links_missing",
  "approved_releasing",
];

/**
 * A Pi collab's share for the creator, in Pi: the merged escrow's
 * `creator_payout_pi`, else the relay's flat `creator_payout_pi`, else the one
 * in the stored `escrow.funded` / `escrow.released` push. Call it on the Pi rail only.
 */
function piShareOf(b: Booking, s: EscrowStateRow | null | undefined): Amount | null {
  const event = eventOf(s);
  const pushed =
    event === "escrow.funded" || event === "escrow.released"
      ? positive(body(s)?.creator_payout_pi)
      : null;
  const pi = positive(b.escrow?.creator_payout_pi) ?? relayPiPayout(b) ?? pushed;
  return pi != null ? { amount: pi, currency: "PI" } : null;
}

/**
 * The creator's share (after the 5% fee), only where SokoSauti sent it:
 * a Pi escrow's `creator_payout_pi`, or the `creator_payout_usd` of a fiat
 * `escrow.funded` delivery for a USD deal. Never computed locally.
 */
export function shareOf(
  b: Booking,
  s: EscrowStateRow | null | undefined,
  stage: Stage,
): Amount | null {
  if (!SHARE_STAGES.includes(stage)) return null;
  if (displayRail(b, s) === "pi") return piShareOf(b, s);
  if (eventOf(s) !== "escrow.funded") return null;
  const usd = Number(body(s)?.creator_payout_usd);
  return Number.isFinite(usd) && usd > 0 && b.deal_currency === "USD"
    ? { amount: usd, currency: "USD" }
    : null;
}

/** What a Pi collab paid the creator, in Pi. */
export function piPaidOf(b: Booking, s?: EscrowStateRow | null): Amount | null {
  return piShareOf(b, s);
}

export type Bucket = "paid" | "pi_paid" | "held" | "on_the_way" | "blocked";

/** Each stage feeds at most one money bucket, so no booking is ever counted twice. */
export const BUCKET_OF: Record<Stage, Bucket | null> = {
  paid: "paid",
  paid_pi: "pi_paid",
  ready: "held",
  changes: "held",
  in_review: "held",
  links_missing: "held",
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
  piPaid: number;
  /** Money held for fiat collabs only: a Pi collab's escrow is counted in `piHeld`. */
  held: { count: number; lines: CurrencyLine[]; inTodo: number };
  /** Pi-rail collabs whose escrow SokoSauti holds. */
  piHeld: number;
  /** `lines` is null unless every collab on the way has a known transfer. */
  onTheWay: { count: number; lines: CurrencyLine[] | null };
  blocked: { needsAccount: CollabItem[]; needsAccountCheck: number; returned: number };
  /** Pi-rail collabs with money in play or paid. */
  piCollabs: number;
  anyMoneyStage: boolean;
};

/** The money card's totals. Sums run per currency and never convert. */
export function moneySummary(items: readonly CollabItem[]): MoneySummary {
  const paid: Array<Amount | null> = [];
  const held: Array<Amount | null> = [];
  const way: Array<Amount | null> = [];
  const needsAccount: CollabItem[] = [];
  let piPaid = 0;
  let inTodo = 0;
  let needsAccountCheck = 0;
  let returned = 0;
  let piCollabs = 0;
  let piHeld = 0;

  for (const item of items) {
    const bucket = BUCKET_OF[item.stage];
    if (!bucket) continue;
    const pi = displayRail(item.b, item.s) === "pi";
    if (pi) piCollabs += 1;
    switch (bucket) {
      case "paid":
        paid.push(transferOf(item.b));
        break;
      case "pi_paid":
        piPaid += 1;
        break;
      case "held":
        // SokoSauti holds Pi for a Pi collab, never the deal's dollar value.
        if (pi) {
          piHeld += 1;
          break;
        }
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
    piPaid,
    held: {
      count: held.length,
      lines: orderedCurrencyLines(sumByCurrency(held)),
      inTodo,
    },
    piHeld,
    onTheWay: {
      count: way.length,
      lines:
        way.length > 0 && wayKnown.length === way.length
          ? orderedCurrencyLines(sumByCurrency(wayKnown))
          : null,
    },
    blocked: { needsAccount, needsAccountCheck, returned },
    piCollabs,
    anyMoneyStage:
      paid.length +
        piPaid +
        held.length +
        piHeld +
        way.length +
        needsAccount.length +
        needsAccountCheck +
        returned >
      0,
  };
}

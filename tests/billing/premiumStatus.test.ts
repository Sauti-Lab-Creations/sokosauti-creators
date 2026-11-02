// What the billing page says for each kind of Premium row: the status card
// line and actions, the plan cards and the downgrade dialog copy. Pure rules
// from src/components/billing/premium-status.ts, no React or backend.
import { describe, expect, it } from "vitest";
import {
  canUndoPending,
  describeCard,
  describeDowngrade,
  describeStatus,
  paidWithLabel,
  pendingChangeOf,
  renewalNote,
  type PremiumRow,
} from "../../src/components/billing/premium-status";

const NOW = new Date("2026-10-19T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

/** A Premium row; every field the page reads, overridable. */
function row(over: Partial<PremiumRow> = {}): PremiumRow {
  return {
    id: "row-1",
    user_id: "user-1",
    plan: "premium",
    status: "active",
    billing_interval: "monthly",
    payment_method: "paystack",
    payment_channel: "mobile_money",
    currency: "KES",
    amount_paid: 650,
    started_at: day(-27),
    current_period_start: day(-27),
    current_period_end: day(3),
    expires_at: day(3),
    auto_renew: false,
    cancel_at_period_end: false,
    pending_plan: null,
    pending_billing: null,
    pending_effective_at: null,
    pending_requested_at: null,
    previous_plan: null,
    previous_plan_ended_at: null,
    payment_failed_at: null,
    paystack_customer_code: null,
    paystack_subscription_code: null,
    paystack_plan_code: null,
    paystack_card_brand: null,
    paystack_card_last4: null,
    paystack_next_payment_date: null,
    ...over,
  };
}

/** A card payer whose Paystack subscription renews the period. */
const cardRow = (over: Partial<PremiumRow> = {}) =>
  row({
    payment_channel: "card",
    auto_renew: true,
    current_period_end: day(30),
    expires_at: day(30),
    paystack_customer_code: "CUS_test",
    paystack_subscription_code: "SUB_test",
    paystack_plan_code: "PLN_test",
    paystack_card_brand: "visa",
    paystack_card_last4: "4242",
    ...over,
  });

/** One of the 20 launch creators after the backfill: a yearly one-off period. */
const launchRow = (over: Partial<PremiumRow> = {}) =>
  row({
    billing_interval: "yearly",
    payment_method: "promo",
    payment_channel: null,
    currency: null,
    amount_paid: null,
    started_at: "2026-10-14T09:00:00.000Z",
    current_period_start: "2026-10-14T09:00:00.000Z",
    current_period_end: "2027-10-14T09:00:00.000Z",
    expires_at: "2027-10-14T09:00:00.000Z",
    ...over,
  });

const kinds = (actions: { kind: string }[]) => actions.map((a) => a.kind);
// Intl puts a no-break space between the currency code and the amount.
const nb = (text: string) => text.replace(/(KES) /g, "$1\u00a0");

describe("describeStatus", () => {
  it("Free with no row offers nothing but the upgrade pitch, in the account kind's words", () => {
    const s = describeStatus(null, NOW, "KES", "creator");
    expect(s.tone).toBe("neutral");
    expect(s.line).toBe(
      "Upgrade for the verification badge, a Creator Directory profile and brand bookings.",
    );
    expect(s.actions).toEqual([]);
    expect(describeStatus(null, NOW, "KES", "brand").line).toBe(
      "Upgrade for the verification badge on your brand profile.",
    );
    // The kind unknown: only what both kinds get.
    expect(describeStatus(null, NOW, "KES").line).toBe("Upgrade for the verification badge.");
  });

  it("a one-off payer with 3 days left counts down and Renew is the main action", () => {
    const s = describeStatus(row(), NOW, "KES");
    expect(s.line).toBe("Active until 22 Oct 2026 · 3 days left");
    expect(s.actions).toEqual([
      { kind: "renew", label: nb("Renew · KES 650 / month"), billing: "monthly", primary: true },
    ]);
  });

  it("Renew names the row's period, priced in the page's currency, whatever the toggle shows", () => {
    // A launch gift renews yearly, like its row.
    expect(describeStatus(launchRow(), NOW, "USD").actions).toEqual([
      { kind: "renew", label: "Renew · $48 / year", billing: "yearly", primary: false },
    ]);
    expect(describeStatus(row(), NOW, "USD").actions[0]).toMatchObject({
      label: "Renew · $5 / month",
      billing: "monthly",
    });
  });

  it("the last day reads 'ends today'", () => {
    const s = describeStatus(
      row({ current_period_end: day(0.1), expires_at: day(0.1) }),
      NOW,
      "KES",
    );
    expect(s.line).toBe("Active until 19 Oct 2026 · ends today");
  });

  it("a launch creator reads naturally: active until the year ends, with Renew", () => {
    const r = launchRow();
    const s = describeStatus(r, NOW, "KES");
    expect(s.tone).toBe("neutral");
    expect(s.line).toBe("Active until 14 Oct 2027 · 360 days left");
    expect(s.actions).toEqual([
      { kind: "renew", label: nb("Renew · KES 6,240 / year"), billing: "yearly", primary: false },
    ]);
    expect(paidWithLabel(r)).toBe("Yearly · Launch gift");
    // Nothing is scheduled: the period simply ends.
    expect(pendingChangeOf(r)).toBeNull();
  });

  it("a row paid any other way gets only the Paystack Renew, on the row's period", () => {
    const other = { payment_method: "manual", payment_channel: "other", currency: "EUR" };
    const s = describeStatus(launchRow(other), NOW, "KES");
    expect(s.actions).toEqual([
      { kind: "renew", label: nb("Renew · KES 6,240 / year"), billing: "yearly", primary: false },
    ]);
    expect(paidWithLabel(launchRow(other))).toBe("Yearly");
    expect(
      paidWithLabel(launchRow({ payment_method: "paystack", payment_channel: "apple_pay" })),
    ).toBe("Yearly · Apple Pay");

    // A month with 2 days left: Renew is the main action.
    const monthly = describeStatus(
      row({ ...other, current_period_end: day(2), expires_at: day(2) }),
      NOW,
      "KES",
    );
    expect(monthly.actions).toEqual([
      { kind: "renew", label: nb("Renew · KES 650 / month"), billing: "monthly", primary: true },
    ]);
  });

  it("a card subscription renews automatically and offers Manage card", () => {
    const s = describeStatus(cardRow(), NOW, "KES");
    expect(s.line).toBe("Renews automatically on 18 Nov 2026 · Visa •••• 4242");
    expect(s.actions).toEqual([{ kind: "manage", label: "Manage card" }]);
  });

  it("an auto-renewing period that has just ended waits for Paystack inside the grace", () => {
    const s = describeStatus(
      cardRow({ current_period_end: day(-1), expires_at: day(-1) }),
      NOW,
      "KES",
    );
    expect(s.line).toContain("Your period ended on 18 Oct 2026");
    expect(s.line).toContain("by 25 Oct 2026");
    expect(kinds(s.actions)).toEqual(["updateCard"]);
  });

  it("a scheduled move to Free reads 'Ends on …, then Free' with Keep Premium", () => {
    const r = cardRow({
      auto_renew: false,
      paystack_subscription_code: null,
      pending_plan: "free",
      pending_effective_at: day(30),
      cancel_at_period_end: true,
    });
    const s = describeStatus(r, NOW, "KES");
    expect(s.line).toBe("Ends on 18 Nov 2026, then Free");
    expect(s.actions).toEqual([{ kind: "cancelPending", label: "Keep Premium", primary: true }]);
  });

  it("a move to Free confirmed in the grace window can't be undone", () => {
    // The server stopped the card and applies the move from the next whole hour.
    const r = cardRow({
      current_period_end: day(-1),
      expires_at: day(-1),
      auto_renew: false,
      paystack_subscription_code: null,
      pending_plan: "free",
      pending_effective_at: "2026-10-19T13:00:00.000Z",
      cancel_at_period_end: true,
    });
    expect(canUndoPending(r, NOW)).toBe(false);
    const s = describeStatus(r, NOW, "KES");
    expect(s.line).toBe("Your Premium ended on 18 Oct 2026. You're moving to Free.");
    expect(s.actions).toEqual([]);
    expect(describeCard("free", r, "monthly", NOW)).toEqual({
      badge: { label: "Scheduled · from 19 Oct 2026" },
    });
  });

  it("an undo is offered while the server accepts it", () => {
    const scheduled = { pending_plan: "free", pending_effective_at: day(30) } as const;
    // Before the period end.
    expect(canUndoPending(cardRow({ ...scheduled, auto_renew: false }), NOW)).toBe(true);
    // In the grace window while the card still renews.
    expect(canUndoPending(cardRow({ current_period_end: day(-1), expires_at: day(-1) }), NOW)).toBe(
      true,
    );
    // A Free row has nothing to keep.
    expect(canUndoPending(row({ plan: "free", pending_plan: "premium" }), NOW)).toBe(false);
  });

  it("a cancellation made on Paystack's page reads as a move to Free", () => {
    const s = describeStatus(
      cardRow({ cancel_at_period_end: true, auto_renew: false }),
      NOW,
      "KES",
    );
    expect(s.line).toBe("Ends on 18 Nov 2026, then Free");
  });

  it("yearly → monthly with a card names the charge, in the currency the card paid in", () => {
    const r = cardRow({
      billing_interval: "yearly",
      currency: "USD",
      pending_plan: "premium",
      pending_billing: "monthly",
      pending_effective_at: day(30),
      cancel_at_period_end: true,
    });
    const s = describeStatus(r, NOW, "KES");
    expect(s.line).toBe(
      "Switching to monthly on 18 Nov 2026 · $5 will be charged to Visa •••• 4242",
    );
    expect(s.actions).toEqual([{ kind: "cancelPending", label: "Keep yearly", primary: true }]);
  });

  it("yearly → monthly without a card says to pay then", () => {
    const r = launchRow({
      pending_plan: "premium",
      pending_billing: "monthly",
      pending_effective_at: "2027-10-14T09:00:00.000Z",
      cancel_at_period_end: true,
    });
    const s = describeStatus(r, NOW, "KES");
    expect(s.line).toBe(
      "Your yearly Premium ends on 14 Oct 2027. Pay for monthly then to continue.",
    );
    expect(kinds(s.actions)).toEqual(["cancelPending"]);
  });

  it("a failed card payment warns and offers Update card", () => {
    const s = describeStatus(cardRow({ payment_failed_at: day(-1) }), NOW, "KES");
    expect(s.tone).toBe("warning");
    expect(s.line).toBe(
      "Your last payment failed. Update your card by 18 Nov 2026 to keep Premium.",
    );
    expect(kinds(s.actions)).toEqual(["updateCard"]);
  });

  it("Premium that ended 2 days ago offers Renew for 14 days", () => {
    const ended = row({
      plan: "free",
      billing_interval: null,
      current_period_end: null,
      expires_at: null,
      previous_plan: "premium",
      previous_plan_ended_at: day(-2),
    });
    const s = describeStatus(ended, NOW, "KES");
    expect(s.line).toBe("Your Premium ended on 17 Oct 2026");
    // The ended row has no period left, so Renew is monthly.
    expect(s.actions).toEqual([
      { kind: "renew", label: nb("Renew · KES 650 / month"), billing: "monthly", primary: true },
    ]);

    const old = describeStatus({ ...ended, previous_plan_ended_at: day(-15) }, NOW, "KES");
    expect(old.actions).toEqual([]);
  });

  it("a declined renewal that ended Premium says so, with Update card and Renew", () => {
    const s = describeStatus(
      row({
        plan: "free",
        current_period_end: null,
        expires_at: null,
        previous_plan: "premium",
        previous_plan_ended_at: day(-2),
        payment_failed_at: day(-2),
      }),
      NOW,
      "KES",
    );
    expect(s.tone).toBe("warning");
    expect(s.line).toBe(
      "Your card was declined on 17 Oct 2026 and your Premium ended on 17 Oct 2026. Update your card or renew.",
    );
    expect(kinds(s.actions)).toEqual(["updateCard", "renew"]);
  });

  it("a Free row with a scheduled monthly target offers to pay for it", () => {
    const s = describeStatus(
      row({ plan: "free", pending_plan: "premium", pending_billing: "monthly" }),
      NOW,
      "KES",
    );
    expect(s.actions).toEqual([
      {
        kind: "payPending",
        label: "Continue on Premium: pay now",
        billing: "monthly",
        primary: true,
      },
    ]);
  });
});

describe("describeCard", () => {
  it("Free sees Current plan on Free and Upgrade on Premium, in the toggle's period", () => {
    expect(describeCard("free", null, "monthly").badge?.label).toBe("Current plan");
    expect(describeCard("premium", null, "yearly").cta).toEqual({
      label: "Upgrade to Premium",
      variant: "default",
      action: { kind: "upgrade", billing: "yearly" },
    });
  });

  it("a launch creator is on yearly Premium; Free shows when it ends instead of a button", () => {
    const r = launchRow();
    expect(describeCard("premium", r, "yearly").badge?.label).toBe("Current plan");
    expect(describeCard("free", r, "yearly")).toEqual({
      note: "Your Premium ends on 14 Oct 2027 unless you renew",
    });
    expect(describeCard("premium", r, "monthly").cta?.action).toEqual({
      kind: "downgrade",
      plan: "premium",
      billing: "monthly",
    });
  });

  it("a monthly payer can switch to yearly now and a card payer can move to Free", () => {
    expect(describeCard("premium", row(), "yearly").cta?.action).toEqual({
      kind: "upgrade",
      billing: "yearly",
    });
    expect(describeCard("free", cardRow(), "monthly").cta).toEqual({
      label: "Move to Free at period end",
      variant: "outline",
      action: { kind: "downgrade", plan: "free", billing: null },
    });
    expect(describeCard("premium", cardRow(), "yearly").badge?.sub).toBe(
      "Renews at KES\u00a0650/month",
    );
  });

  it("a Free row with a scheduled Premium target is offered the upgrade, not an undo", () => {
    const r = row({
      plan: "free",
      billing_interval: null,
      current_period_end: null,
      expires_at: null,
      pending_plan: "premium",
      pending_billing: "monthly",
      pending_effective_at: day(-2),
    });
    expect(describeCard("premium", r, "monthly", NOW).cta?.action).toEqual({
      kind: "upgrade",
      billing: "monthly",
    });
  });

  it("a scheduled move shows its date and the way back", () => {
    const r = cardRow({ pending_plan: "free", pending_effective_at: day(30) });
    expect(describeCard("free", r, "monthly")).toEqual({
      badge: { label: "Scheduled · from 18 Nov 2026" },
      cta: { label: "Keep Premium", variant: "outline", action: { kind: "cancelPending" } },
    });
  });
});

describe("describeDowngrade", () => {
  it("Move to Free is dated at the period end and lands on Free", () => {
    const copy = describeDowngrade({ plan: "free", billing: null }, cardRow(), "KES", NOW);
    expect(copy.title).toBe("Move to Free on 18 Nov 2026");
    expect(copy.landsOnFree).toBe(true);
    expect(copy.immediate).toBe(false);
  });

  it("inside the grace window it applies at once", () => {
    const r = cardRow({ current_period_end: day(-1), expires_at: day(-1) });
    const copy = describeDowngrade({ plan: "free", billing: null }, r, "KES", NOW);
    expect(copy.title).toBe("Move to Free now");
    expect(copy.immediate).toBe(true);
  });

  it("yearly → monthly charges the saved card, or lands on Free without one", () => {
    const withCard = describeDowngrade(
      { plan: "premium", billing: "monthly" },
      cardRow({ billing_interval: "yearly" }),
      "USD",
      NOW,
    );
    expect(withCard.landsOnFree).toBe(false);
    // Intl puts a no-break space between the code and the amount.
    expect(withCard.body).toContain("KES\u00a0650");
    expect(withCard.body).toContain("Visa •••• 4242");

    const noCard = describeDowngrade(
      { plan: "premium", billing: "monthly" },
      launchRow(),
      "KES",
      NOW,
    );
    expect(noCard.landsOnFree).toBe(true);
    expect(noCard.title).toBe("Switch to monthly on 14 Oct 2027");
  });
});

describe("renewalNote", () => {
  it("names the one-off KES methods from the channel table", () => {
    expect(renewalNote("KES", "monthly")).toBe(
      "Pay by card and Premium renews every month until you cancel. M-Pesa / Airtel Money, Apple Pay and bank transfer payments are one-off and count down.",
    );
  });

  it("USD offers card and Apple Pay; only the card renews", () => {
    expect(renewalNote("USD", "yearly")).toBe(
      "Pay by card and Premium renews every year until you cancel. Apple Pay payments are one-off and count down.",
    );
  });
});

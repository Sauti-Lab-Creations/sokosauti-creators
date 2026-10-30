import { describe, expect, it } from "vitest";
import type { PremiumRow } from "../../src/components/billing/premium-status";
import { appModeStatus, APP_COLLABS_NOT_AVAILABLE } from "../../src/lib/appModeText";

// The Premium status line in the Android app under Play Billing
// (APP_PURCHASES = "play_billing"): the same facts as the web card, with
// nothing to press and no words that steer to paying. Today the app shows the
// web's card instead (tests/appMode/purchaseSurfaces.test.tsx).

const NOW = new Date("2026-10-19T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

function row(over: Partial<PremiumRow> = {}): PremiumRow {
  return {
    id: "row-1",
    user_id: "user-1",
    plan: "premium",
    status: "active",
    billing_interval: "monthly",
    payment_method: "paystack",
    payment_channel: "card",
    currency: "KES",
    amount_paid: 650,
    started_at: day(-20),
    current_period_start: day(-20),
    current_period_end: day(10),
    expires_at: day(10),
    auto_renew: true,
    cancel_at_period_end: false,
    pending_plan: null,
    pending_billing: null,
    pending_effective_at: null,
    pending_requested_at: null,
    previous_plan: null,
    previous_plan_ended_at: null,
    payment_failed_at: null,
    paystack_customer_code: "CUS_x",
    paystack_subscription_code: "SUB_x",
    paystack_plan_code: "PLN_x",
    paystack_card_brand: "visa",
    paystack_card_last4: "4242",
    paystack_next_payment_date: day(10),
    ...over,
  };
}

/** Words that would steer a buyer to pay or change a plan. */
const STEERING =
  /upgrade|update (your )?card|renew now|\bpay\b|pay (for|now)|checkout|top up|cancel|keep premium|manage|billing page|see plans|go premium|\bwebsite|sokosauti\.com/i;

const cases: Array<{ name: string; row: PremiumRow | null; line: string; tone?: "warning" }> = [
  { name: "a Free account", row: null, line: "You're on the Free plan." },
  {
    name: "a Premium account that renews",
    row: row(),
    line: "Premium renews on 29 Oct 2026.",
  },
  {
    name: "a Premium account that ends at the period end",
    row: row({ auto_renew: false, cancel_at_period_end: true }),
    line: "Premium ends on 29 Oct 2026, then you move to Free.",
  },
  {
    name: "a Premium account with a failed payment",
    row: row({ payment_failed_at: day(-1) }),
    line: "Your last payment failed.",
    tone: "warning",
  },
  {
    name: "a Premium account that lapsed without auto-renew",
    row: row({ auto_renew: false }),
    line: "Premium is active until 29 Oct 2026.",
  },
  {
    name: "a Premium account changing from yearly to monthly",
    row: row({
      pending_plan: "premium",
      pending_billing: "monthly",
      pending_effective_at: day(10),
    }),
    line: "Your Premium changes to monthly billing on 29 Oct 2026.",
  },
  {
    name: "a Free account whose Premium ended recently after a declined card",
    row: row({
      plan: "free",
      previous_plan: "premium",
      previous_plan_ended_at: day(-2),
      payment_failed_at: day(-2),
    }),
    line: "Your card was declined on 17 Oct 2026, so your Premium ended on 17 Oct 2026.",
    tone: "warning",
  },
];

describe("appModeStatus", () => {
  for (const c of cases) {
    it(`reads for ${c.name}`, () => {
      const got = appModeStatus(c.row, NOW);
      expect(got.line).toBe(c.line);
      expect(got.tone).toBe(c.tone ?? "neutral");
    });
  }

  it("never names an action that pays, renews, changes or points to the web", () => {
    for (const c of cases) {
      const { line } = appModeStatus(c.row, NOW);
      expect(line, c.name).not.toMatch(STEERING);
    }
  });
});

describe("app-mode copy", () => {
  it("says collabs aren't available without offering a way to buy them", () => {
    expect(APP_COLLABS_NOT_AVAILABLE).toBe("Collabs aren't available on your account yet.");
    expect(APP_COLLABS_NOT_AVAILABLE).not.toMatch(STEERING);
  });
});

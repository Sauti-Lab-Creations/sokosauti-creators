// Port of SokoSauti's tests/paystackFulfillRules.test.ts to creators Premium,
// plus the ownership markers this app shares with SokoSauti's router.
import { describe, expect, it } from "vitest";
import {
  cardSubscriptionWanted,
  expectedPlanAmount,
  inferBilling,
  isCreatorsMetadata,
  isCreatorsPlanName,
  isCreatorsReference,
  isStaleSubscriptionCharge,
  matchCreatorsPlan,
  notBeforeFor,
  pickMetadata,
  subscriptionTerms,
} from "../../src/lib/billing/fulfill-rules";
import { PRICING } from "../../src/lib/billing/pricing";

const now = new Date("2026-10-17T12:00:00Z");

describe("metadata fallback", () => {
  it("keeps our own metadata when it names the buyer", () => {
    const own = { app: "creators", user_id: "u1", plan: "premium", billing: "monthly" };
    expect(pickMetadata(own, { user_id: "other" })).toBe(own);
  });
  it("falls back when Paystack's renewal metadata lacks a user", () => {
    const fallback = { app: "creators", user_id: "u1", plan: "premium" };
    expect(pickMetadata({ invoice_action: "create" }, fallback)).toBe(fallback);
    expect(pickMetadata(0, fallback)).toBe(fallback);
    expect(pickMetadata("", fallback)).toBe(fallback);
  });
  it("returns the transaction metadata when nothing better exists", () => {
    expect(pickMetadata({ invoice_action: "create" }, undefined)).toEqual({
      invoice_action: "create",
    });
    expect(pickMetadata(null, {})).toEqual({});
  });
});

describe("ownership markers", () => {
  it("recognises creators checkout metadata, including the legacy purpose", () => {
    expect(isCreatorsMetadata({ app: "creators", purpose: "creator_premium", user_id: "u" })).toBe(
      true,
    );
    expect(isCreatorsMetadata({ purpose: "creator_premium" })).toBe(true);
    expect(isCreatorsMetadata({ purpose: "premium_subscription_1mo", user_id: "u" })).toBe(true);
  });
  it("does not claim SokoSauti's metadata", () => {
    expect(isCreatorsMetadata({ user_id: "u", plan: "lite", source: "sokosauti_inline" })).toBe(
      false,
    );
    expect(isCreatorsMetadata({ purpose: "credit_topup" })).toBe(false);
    expect(isCreatorsMetadata({ purpose: "collab_escrow" })).toBe(false);
    expect(isCreatorsMetadata({ invoice_action: "create" })).toBe(false);
    expect(isCreatorsMetadata(0)).toBe(false);
  });
  it("recognises creators references, new and legacy", () => {
    expect(isCreatorsReference("SSC-PREMIUM-MONTHLY-20261019-AB12CD34EF")).toBe(true);
    expect(isCreatorsReference("ss_premium_0f3a_1760000000000")).toBe(true);
    expect(isCreatorsReference("SS-LITE-MONTHLY-20261019-AB12CD34EF")).toBe(false);
    expect(isCreatorsReference("CAMP42-abc")).toBe(false);
    expect(isCreatorsReference(null)).toBe(false);
  });
  it("recognises the creators plan-name prefix only", () => {
    expect(isCreatorsPlanName("SokoSauti Creators Premium · Monthly · USD")).toBe(true);
    expect(isCreatorsPlanName("SokoSauti Premium · Monthly · USD")).toBe(false);
    expect(isCreatorsPlanName(undefined)).toBe(false);
  });
});

describe("Paystack plan matching", () => {
  const monthlyUsd = {
    name: "SokoSauti Creators Premium · Monthly · USD",
    currency: "USD",
    amount: PRICING.USD.premium.monthly,
    interval: "monthly",
  };
  it("matches a creators-named plan at a creators price", () => {
    expect(matchCreatorsPlan(monthlyUsd)).toEqual({
      plan: "premium",
      billing: "monthly",
      currency: "USD",
      amountMinor: 500,
    });
    expect(
      matchCreatorsPlan({
        name: "SokoSauti Creators Premium · Yearly · KES",
        currency: "kes",
        amount: PRICING.KES.premium.yearly,
        interval: "annually",
      }),
    ).toEqual({ plan: "premium", billing: "yearly", currency: "KES", amountMinor: 624_000 });
  });
  it("never matches on price alone", () => {
    expect(
      matchCreatorsPlan({ ...monthlyUsd, name: "SokoSauti Premium · Monthly · USD" }),
    ).toBeNull();
    expect(matchCreatorsPlan({ ...monthlyUsd, name: undefined })).toBeNull();
    expect(matchCreatorsPlan({ ...monthlyUsd, name: "Monthly retainer" })).toBeNull();
  });
  it("needs the interval, currency and amount of a PRICING cell too", () => {
    expect(matchCreatorsPlan({ ...monthlyUsd, interval: "annually" })).toBeNull();
    expect(matchCreatorsPlan({ ...monthlyUsd, amount: 1_500 })).toBeNull();
    expect(matchCreatorsPlan({ ...monthlyUsd, currency: "NGN" })).toBeNull();
  });
});

describe("expected amount", () => {
  it("uses the frozen Paystack plan amount for plan-code payments", () => {
    const knownPlan = {
      plan: "premium" as const,
      billing: "monthly" as const,
      currency: "KES" as const,
      amountMinor: 60_000,
    };
    expect(
      expectedPlanAmount({ plan: "premium", billing: "monthly", currency: "KES", knownPlan }),
    ).toEqual({ amountMinor: 60_000, currency: "KES" });
  });
  it("uses the price table otherwise", () => {
    expect(
      expectedPlanAmount({ plan: "premium", billing: "yearly", currency: "USD", knownPlan: null }),
    ).toEqual({ amountMinor: PRICING.USD.premium.yearly, currency: "USD" });
  });
  it("infers yearly from what was paid", () => {
    expect(inferBilling(PRICING.KES.premium.yearly, "KES", "premium")).toBe("yearly");
    expect(inferBilling(PRICING.KES.premium.monthly, "KES", "premium")).toBe("monthly");
  });
});

describe("stale-subscription guard", () => {
  const charge = {
    plan: "premium" as const,
    billing: "monthly" as const,
    currency: "KES" as const,
  };
  type Row = {
    plan: string;
    billing_interval: string | null;
    auto_renew: boolean | null;
    paystack_plan_code: string | null;
    pending_plan: string | null;
    pending_billing: string | null;
    currency: string | null;
  };
  // A yearly Premium card subscriber unless overridden.
  const row = (over: Partial<Row>): Row => ({
    plan: "premium",
    billing_interval: "yearly",
    auto_renew: true,
    paystack_plan_code: "PLN_yearly",
    pending_plan: null,
    pending_billing: null,
    currency: "KES",
    ...over,
  });

  it("flags a charge for a plan the account is no longer on", () => {
    // The old monthly subscription charges after the switch to yearly.
    expect(isStaleSubscriptionCharge({ chargePlanCode: "PLN_monthly", charge, row: row({}) })).toBe(
      true,
    );
  });
  it("accepts the row's current plan code", () => {
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_yearly",
        charge: { ...charge, billing: "yearly" },
        row: row({}),
      }),
    ).toBe(false);
  });
  it("accepts the scheduled target even when its code is not on the row yet", () => {
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_monthly",
        charge,
        row: row({ pending_plan: "premium", pending_billing: "monthly" }),
      }),
    ).toBe(false);
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_monthly",
        charge,
        row: row({ pending_plan: "premium", pending_billing: "yearly" }),
      }),
    ).toBe(true);
  });
  it("cannot judge a row with no recorded plan code, or no row at all", () => {
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_monthly",
        charge,
        row: row({ paystack_plan_code: null }),
      }),
    ).toBe(false);
    expect(isStaleSubscriptionCharge({ chargePlanCode: "PLN_monthly", charge, row: null })).toBe(
      false,
    );
  });
  it("lets a late retry through on a row that fell to Free but kept its plan code", () => {
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_monthly",
        charge,
        row: row({
          plan: "free",
          billing_interval: null,
          auto_renew: false,
          paystack_plan_code: "PLN_monthly",
        }),
      }),
    ).toBe(false);
  });
  it("flags any plan charge but their own for a one-off payer, who wants no subscription", () => {
    // Paid a year by M-Pesa; the old monthly card subscription charges anyway.
    const oneOff = row({ billing_interval: "yearly", auto_renew: false, paystack_plan_code: null });
    expect(isStaleSubscriptionCharge({ chargePlanCode: "PLN_monthly", charge, row: oneOff })).toBe(
      true,
    );
    // Even when the retired plan code is still on the row (its disable failed).
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_monthly",
        charge,
        row: { ...oneOff, paystack_plan_code: "PLN_monthly" },
      }),
    ).toBe(true);
    // The same plan and billing is a renewal of what they paid for, not stale.
    const monthlyOneOff = row({
      billing_interval: "monthly",
      auto_renew: false,
      paystack_plan_code: null,
    });
    expect(
      isStaleSubscriptionCharge({ chargePlanCode: "PLN_monthly", charge, row: monthlyOneOff }),
    ).toBe(false);
    // A row with no billing recorded counts as monthly.
    expect(
      isStaleSubscriptionCharge({
        chargePlanCode: "PLN_monthly",
        charge,
        row: row({ billing_interval: null, auto_renew: false, paystack_plan_code: null }),
      }),
    ).toBe(false);
  });
  it("always accepts the scheduled target, even on a one-off row whose handle was lost", () => {
    const lostHandle = row({
      auto_renew: false,
      paystack_plan_code: null,
      pending_plan: "premium",
      pending_billing: "monthly",
    });
    expect(
      isStaleSubscriptionCharge({ chargePlanCode: "PLN_monthly", charge, row: lostHandle }),
    ).toBe(false);
  });
});

describe("saved card after a checkout", () => {
  it("subscribes a reusable card paid through a checkout that carried no plan", () => {
    expect(
      cardSubscriptionWanted({
        planCode: null,
        channel: "card",
        reusable: true,
        authorizationCode: "AUTH_test_1",
      }),
    ).toBe(true);
  });
  it("leaves everything else to count down", () => {
    expect(
      cardSubscriptionWanted({
        planCode: null,
        channel: "mobile_money",
        reusable: false,
        authorizationCode: "AUTH_test_1",
      }),
    ).toBe(false);
    expect(
      cardSubscriptionWanted({
        planCode: null,
        channel: "card",
        reusable: false,
        authorizationCode: "AUTH_test_1",
      }),
    ).toBe(false);
    expect(
      cardSubscriptionWanted({
        planCode: null,
        channel: "card",
        reusable: true,
        authorizationCode: null,
      }),
    ).toBe(false);
    // A renewal charge from a subscription we already created needs no second one.
    expect(
      cardSubscriptionWanted({
        planCode: "PLN_x",
        channel: "card",
        reusable: true,
        authorizationCode: "AUTH_test_1",
      }),
    ).toBe(false);
  });
});

describe("renewal terms", () => {
  it("auto-renews only a reusable card on a Paystack plan", () => {
    expect(subscriptionTerms({ planCode: "PLN_x", channel: "card", reusable: true })).toEqual({
      autoRenew: true,
      planCode: "PLN_x",
    });
  });
  it("drops the plan code for anything that must count down", () => {
    expect(subscriptionTerms({ planCode: "PLN_x", channel: "card", reusable: false })).toEqual({
      autoRenew: false,
      planCode: null,
    });
    expect(
      subscriptionTerms({ planCode: "PLN_x", channel: "mobile_money", reusable: false }),
    ).toEqual({ autoRenew: false, planCode: null });
    expect(subscriptionTerms({ planCode: null, channel: "card", reusable: true })).toEqual({
      autoRenew: false,
      planCode: null,
    });
  });
});

describe("notBefore for a scheduled change charged early", () => {
  const effective = "2026-10-20T00:00:00.000Z";
  it("returns the scheduled date when the payment is for the pending target", () => {
    const r = notBeforeFor(
      { pending_plan: "premium", pending_billing: "monthly", pending_effective_at: effective },
      { plan: "premium", billing: "monthly" },
      now,
    );
    expect(r?.toISOString()).toBe(effective);
  });
  it("is null for another billing, a past date, a pending Free or no pending change", () => {
    expect(
      notBeforeFor(
        { pending_plan: "premium", pending_billing: "yearly", pending_effective_at: effective },
        { plan: "premium", billing: "monthly" },
        now,
      ),
    ).toBeNull();
    expect(
      notBeforeFor(
        {
          pending_plan: "premium",
          pending_billing: "monthly",
          pending_effective_at: "2026-10-01T00:00:00Z",
        },
        { plan: "premium", billing: "monthly" },
        now,
      ),
    ).toBeNull();
    expect(
      notBeforeFor(
        { pending_plan: "free", pending_billing: null, pending_effective_at: effective },
        { plan: "premium", billing: "monthly" },
        now,
      ),
    ).toBeNull();
    expect(notBeforeFor(null, { plan: "premium", billing: "monthly" }, now)).toBeNull();
  });
});

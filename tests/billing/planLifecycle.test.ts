// Port of SokoSauti's tests/planLifecycle.test.ts to the creators plan set
// (Free tier 0, Premium tier 1).
import { describe, expect, it } from "vitest";
import {
  PLAN_KEYS,
  addCycle,
  channelFromPaystack,
  daysUntil,
  isDowngrade,
  isPlanKey,
  isRenewal,
  isUpgrade,
  nextPeriodEnd,
  periodEnd,
  planDisplayName,
  planTier,
} from "../../src/lib/billing/plan-lifecycle";

describe("plan tiers and names", () => {
  it("ranks Free and Premium; anything else ranks with Free", () => {
    expect(PLAN_KEYS).toEqual(["free", "premium"]);
    expect(planTier("free")).toBe(0);
    expect(planTier("premium")).toBe(1);
    expect(planTier(null)).toBe(0);
    expect(planTier("mystery")).toBe(0);
    // SokoSauti's keys mean nothing here.
    expect(planTier("lite")).toBe(0);
    expect(planTier("pro")).toBe(0);
    expect(isPlanKey("starter")).toBe(false);
  });
  it("names the plans", () => {
    expect(planDisplayName("premium")).toBe("Premium");
    expect(planDisplayName("free")).toBe("Free");
    expect(planDisplayName(undefined)).toBe("Free");
    expect(planDisplayName("mystery")).toBe("Free");
  });
});

describe("upgrade vs downgrade", () => {
  it("treats Premium → Free as a downgrade, never an upgrade", () => {
    expect(isDowngrade({ plan: "premium", billing: "monthly" }, { plan: "free" })).toBe(true);
    expect(isDowngrade({ plan: "premium", billing: "yearly" }, { plan: "free" })).toBe(true);
    expect(isUpgrade({ plan: "premium", billing: "monthly" }, { plan: "free" })).toBe(false);
  });
  it("treats Free → Premium as an upgrade, whatever the billing", () => {
    expect(isUpgrade({ plan: "free" }, { plan: "premium", billing: "monthly" })).toBe(true);
    expect(isUpgrade({ plan: "free" }, { plan: "premium", billing: "yearly" })).toBe(true);
    expect(isDowngrade({ plan: "free" }, { plan: "premium", billing: "monthly" })).toBe(false);
  });
  it("moves within Premium by billing: yearly is up, monthly is down", () => {
    expect(
      isUpgrade({ plan: "premium", billing: "monthly" }, { plan: "premium", billing: "yearly" }),
    ).toBe(true);
    expect(
      isDowngrade({ plan: "premium", billing: "yearly" }, { plan: "premium", billing: "monthly" }),
    ).toBe(true);
    expect(
      isDowngrade({ plan: "premium", billing: "monthly" }, { plan: "premium", billing: "monthly" }),
    ).toBe(false);
    expect(
      isUpgrade({ plan: "premium", billing: "yearly" }, { plan: "premium", billing: "yearly" }),
    ).toBe(false);
  });
  it("never calls Free to Free a change", () => {
    expect(isDowngrade({ plan: "free" }, { plan: "free" })).toBe(false);
    expect(isUpgrade({ plan: "free" }, { plan: "free" })).toBe(false);
  });
});

describe("paid periods", () => {
  const now = new Date("2026-10-17T12:00:00Z");
  it("reads current_period_end before the legacy expires_at", () => {
    expect(
      periodEnd({
        current_period_end: "2026-11-01T00:00:00Z",
        expires_at: "2026-12-01T00:00:00Z",
      })?.toISOString(),
    ).toBe("2026-11-01T00:00:00.000Z");
    expect(periodEnd({ expires_at: "2026-12-01T00:00:00Z" })?.toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(periodEnd({})).toBeNull();
    expect(periodEnd({ expires_at: "not a date" })).toBeNull();
  });
  it("adds a month or a year in UTC", () => {
    expect(addCycle(now, "monthly").toISOString()).toBe("2026-11-17T12:00:00.000Z");
    expect(addCycle(now, "yearly").toISOString()).toBe("2027-10-17T12:00:00.000Z");
  });
  it("starts a new period now for a first purchase", () => {
    const { start, end } = nextPeriodEnd({
      now,
      billing: "monthly",
      currentEnd: new Date("2026-10-25T00:00:00Z"),
      renewal: false,
    });
    expect(start.toISOString()).toBe(now.toISOString());
    expect(end.toISOString()).toBe("2026-11-17T12:00:00.000Z");
  });
  it("extends a running period from its end when Premium is renewed early", () => {
    const currentEnd = new Date("2026-10-25T00:00:00Z");
    const { start, end } = nextPeriodEnd({ now, billing: "monthly", currentEnd, renewal: true });
    expect(start.toISOString()).toBe(currentEnd.toISOString());
    expect(end.toISOString()).toBe("2026-11-25T00:00:00.000Z");
  });
  it("starts from now when a renewal arrives after the period ended", () => {
    const { start } = nextPeriodEnd({
      now,
      billing: "monthly",
      currentEnd: new Date("2026-10-01T00:00:00Z"),
      renewal: true,
    });
    expect(start.toISOString()).toBe(now.toISOString());
  });
  it("recognises a Premium renewal inside the period, whatever the billing", () => {
    const row = {
      plan: "premium",
      billing_interval: "monthly",
      current_period_end: "2026-10-25T00:00:00Z",
    };
    expect(isRenewal(row, { plan: "premium", billing: "monthly" }, now)).toBe(true);
    // A switch to yearly extends from the current period end.
    expect(isRenewal(row, { plan: "premium", billing: "yearly" }, now)).toBe(true);
    // Free is never renewed, and a Free row never "renews" into Premium.
    expect(isRenewal(row, { plan: "free", billing: "monthly" }, now)).toBe(false);
    expect(
      isRenewal(
        { plan: "free", current_period_end: null },
        { plan: "premium", billing: "monthly" },
        now,
      ),
    ).toBe(false);
    expect(
      isRenewal(
        { ...row, current_period_end: "2026-10-01T00:00:00Z" },
        { plan: "premium", billing: "monthly" },
        now,
      ),
    ).toBe(false);
    // Rows activated before billing_interval existed (the launch backfill) count too.
    expect(
      isRenewal(
        { plan: "premium", expires_at: "2027-06-06T00:00:00Z" },
        { plan: "premium", billing: "monthly" },
        now,
      ),
    ).toBe(true);
  });
  it("starts a yearly switch at the current period end", () => {
    const currentEnd = new Date("2026-10-25T00:00:00Z");
    const { start, end } = nextPeriodEnd({ now, billing: "yearly", currentEnd, renewal: true });
    expect(start.toISOString()).toBe(currentEnd.toISOString());
    expect(end.toISOString()).toBe("2027-10-25T00:00:00.000Z");
  });
  it("keeps the rest of a promo year when the creator pays monthly", () => {
    const promoEnd = new Date("2027-06-06T00:00:00Z");
    const renewal = isRenewal(
      { plan: "premium", billing_interval: "yearly", current_period_end: promoEnd.toISOString() },
      { plan: "premium", billing: "monthly" },
      now,
    );
    const { end } = nextPeriodEnd({ now, billing: "monthly", currentEnd: promoEnd, renewal });
    expect(end.toISOString()).toBe("2027-07-06T00:00:00.000Z");
  });
  it("counts whole days left and never goes negative", () => {
    expect(daysUntil(new Date("2026-10-20T11:00:00Z"), now)).toBe(3);
    expect(daysUntil(new Date("2026-10-10T00:00:00Z"), now)).toBe(0);
  });
});

describe("payment channels", () => {
  it("normalises Paystack channel names", () => {
    expect(channelFromPaystack("card")).toBe("card");
    expect(channelFromPaystack("Mobile_Money")).toBe("mobile_money");
    expect(channelFromPaystack("bank_transfer")).toBe("bank_transfer");
    expect(channelFromPaystack("apple_pay")).toBe("apple_pay");
    expect(channelFromPaystack(undefined)).toBe("other");
    expect(channelFromPaystack("qr")).toBe("other");
  });
});

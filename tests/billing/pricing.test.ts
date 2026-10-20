import { describe, expect, it } from "vitest";
import {
  CURRENCIES,
  PAYSTACK_PLAN_PREFIX,
  PI_PREMIUM_MONTHLY,
  PRICING,
  YEARLY_ENABLED,
  enabledCurrencies,
  isBilling,
  isCurrency,
  paystackPlanName,
  premiumReference,
  type Billing,
  type Currency,
} from "../../src/lib/billing/pricing";
import { CURRENCY_CHANNELS, paymentMethodLabel } from "../../src/lib/billing/payment-methods";

// SokoSauti's plan prices (src/lib/pricing-table.ts in the sokosauti repo), in
// minor units. A creators price equal to one of these could let a price-only
// match on SokoSauti's side claim a creators plan, so none may collide.
const SOKOSAUTI_PRICING: Record<string, Record<string, Record<Billing, number>>> = {
  KES: {
    lite: { monthly: 1_950_00, yearly: 18_720_00 },
    starter: { monthly: 6_500_00, yearly: 62_400_00 },
    pro: { monthly: 19_500_00, yearly: 187_200_00 },
  },
  NGN: {
    lite: { monthly: 24_000_00, yearly: 230_400_00 },
    starter: { monthly: 80_000_00, yearly: 768_000_00 },
    pro: { monthly: 240_000_00, yearly: 2_304_000_00 },
  },
  GHS: {
    lite: { monthly: 225_00, yearly: 2_160_00 },
    starter: { monthly: 750_00, yearly: 7_200_00 },
    pro: { monthly: 2_250_00, yearly: 21_600_00 },
  },
  USD: {
    lite: { monthly: 15_00, yearly: 144_00 },
    starter: { monthly: 50_00, yearly: 480_00 },
    pro: { monthly: 150_00, yearly: 1_440_00 },
  },
};

describe("price table", () => {
  it("charges the owner's prices: KES 650 / 6,240 and USD 5 / 48", () => {
    expect(PRICING.KES.premium).toEqual({ monthly: 65_000, yearly: 624_000 });
    expect(PRICING.USD.premium).toEqual({ monthly: 500, yearly: 4_800 });
    expect(YEARLY_ENABLED).toBe(true);
    expect(PI_PREMIUM_MONTHLY).toBe(50);
  });
  it("prices yearly at monthly × 12 less 20%", () => {
    for (const c of CURRENCIES) {
      expect(PRICING[c].premium.yearly).toBe(Math.round(PRICING[c].premium.monthly * 12 * 0.8));
    }
  });
  it("never equals a SokoSauti price in the same currency and period", () => {
    for (const currency of CURRENCIES) {
      for (const billing of ["monthly", "yearly"] as Billing[]) {
        const ours = PRICING[currency].premium[billing];
        for (const plan of Object.values(SOKOSAUTI_PRICING[currency] ?? {})) {
          expect(plan[billing]).not.toBe(ours);
        }
      }
    }
  });
  it("lists KES first and only KES and USD", () => {
    expect(CURRENCIES).toEqual(["KES", "USD"]);
    expect(isCurrency("KES")).toBe(true);
    expect(isCurrency("NGN")).toBe(false);
    expect(isBilling("yearly")).toBe(true);
    expect(isBilling("annually")).toBe(false);
  });
});

describe("ownership markers", () => {
  it("names Paystack plans with the creators prefix", () => {
    expect(paystackPlanName("monthly", "USD")).toBe("SokoSauti Creators Premium · Monthly · USD");
    expect(paystackPlanName("yearly", "KES")).toBe("SokoSauti Creators Premium · Yearly · KES");
    for (const c of CURRENCIES as Currency[]) {
      for (const b of ["monthly", "yearly"] as Billing[]) {
        expect(paystackPlanName(b, c).startsWith(PAYSTACK_PLAN_PREFIX)).toBe(true);
      }
    }
  });
  it("mints references Paystack accepts, in the SSC- format", () => {
    const now = new Date("2026-10-19T23:59:00Z");
    expect(premiumReference("monthly", now, "ab12cd34ef")).toBe(
      "SSC-PREMIUM-MONTHLY-20261019-AB12CD34EF",
    );
    expect(premiumReference("yearly", now, "x_y-z")).toBe("SSC-PREMIUM-YEARLY-20261019-XYZ0000000");
    for (let i = 0; i < 20; i++) {
      const ref = premiumReference(i % 2 ? "monthly" : "yearly");
      expect(ref).toMatch(/^[A-Za-z0-9.=-]+$/);
      expect(ref).toMatch(/^SSC-PREMIUM-(MONTHLY|YEARLY)-\d{8}-[A-Z0-9]{10}$/);
    }
  });
});

describe("enabled currencies", () => {
  it("defaults to KES and USD", () => {
    expect(enabledCurrencies("KES,USD")).toEqual(["KES", "USD"]);
    expect(enabledCurrencies("")).toEqual(["KES", "USD"]);
  });
  it("keeps only table currencies, in display order", () => {
    expect(enabledCurrencies(" usd , ngn ,kes")).toEqual(["KES", "USD"]);
    expect(enabledCurrencies("USD")).toEqual(["USD"]);
  });
  it("falls back to KES when nothing valid is left", () => {
    expect(enabledCurrencies("NGN,GHS")).toEqual(["KES"]);
  });
});

describe("payment methods", () => {
  it("offers M-Pesa, card, Apple Pay and bank transfer in KES, and cards and Apple Pay in USD", () => {
    expect(CURRENCY_CHANNELS).toEqual({
      KES: ["mobile_money", "card", "apple_pay", "bank_transfer"],
      USD: ["card", "apple_pay"],
    });
    expect(paymentMethodLabel("apple_pay", "USD")).toBe("Apple Pay");
    expect(paymentMethodLabel("mobile_money", "KES")).toBe("M-Pesa / Airtel Money");
    expect(paymentMethodLabel("card", "USD")).toBe("International card");
    expect(paymentMethodLabel("card", "KES")).toBe("Card");
  });
});

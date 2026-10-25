import { afterEach, describe, expect, it } from "vitest";
import {
  accountLabel,
  campaignEnded,
  deliverablesLine,
  dueInfo,
  formatDay,
  formatMoney,
  formatRange,
  formatRate,
  initials,
  moneyParts,
  orderedCurrencyLines,
  parseRateInput,
  parseDay,
  relativeUpdated,
  sentAgo,
  sumByCurrency,
} from "../../src/lib/collab/format";
import { NOW } from "./fixtures/collab";

const TZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = TZ;
});

describe("formatMoney", () => {
  it("never shows 0, a negative, a missing amount or a missing currency", () => {
    expect(formatMoney(0, "USD")).toBeNull();
    expect(formatMoney(-5, "USD")).toBeNull();
    expect(formatMoney(null, "KES")).toBeNull();
    expect(formatMoney(Number.NaN, "KES")).toBeNull();
    expect(formatMoney(5, null)).toBeNull();
    expect(formatMoney(5, " ")).toBeNull();
  });

  it("groups thousands and uses the currency's own symbol", () => {
    expect(formatMoney(1000, "USD")).toBe("$1,000");
    expect(formatMoney(122550, "KES")).toBe("KSh 122,550");
    expect(formatMoney(12255.5, "KES")).toBe("KSh 12,255.50");
    expect(formatMoney(2205900, "kes")).toBe("KSh 2,205,900");
    expect(formatMoney(5000, "XOF")).toBe("XOF 5,000");
    expect(formatMoney(1500, "NGN")).toBe("₦1,500");
    expect(formatMoney(12.5, "PI")).toBe("12.5 π");
    expect(formatMoney(10920.7955, "PI")).toBe("10,920.7955 π");
  });

  it("splits the hero number", () => {
    expect(moneyParts(2205900, "KES")).toEqual({ symbol: "KSh", number: "2,205,900" });
    expect(moneyParts(1000, "USD")).toEqual({ symbol: "$", number: "1,000" });
    expect(moneyParts(0, "USD")).toBeNull();
  });
});

describe("formatRate", () => {
  it("reads Not set for null or 0, never $0", () => {
    expect(formatRate(0, "USD")).toBe("Not set");
    expect(formatRate(null, "USD")).toBe("Not set");
    expect(formatRate(undefined, "USD")).toBe("Not set");
  });
  it("uses the rate card's own currency", () => {
    expect(formatRate(1000, "USD")).toBe("$1,000");
    expect(formatRate(5000, "KES")).toBe("KSh 5,000");
  });
});

describe("sumByCurrency", () => {
  it("never adds one currency to another", () => {
    const sums = sumByCurrency([
      { amount: 122550, currency: "KES" },
      { amount: 1000, currency: "USD" },
      { amount: 12255.5, currency: "KES" },
    ]);
    expect(sums.get("KES")).toEqual({ sum: 134805.5, count: 2 });
    expect(sums.get("USD")).toEqual({ sum: 1000, count: 1 });
    expect(sums.size).toBe(2);
  });

  it("sums in minor units, so cents never drift", () => {
    const sums = sumByCurrency(
      Array.from({ length: 10 }, () => ({ amount: 0.1, currency: "USD" })),
    );
    expect(sums.get("USD")!.sum).toBe(1);
  });

  it("skips amounts it cannot trust", () => {
    expect(
      sumByCurrency([{ amount: 0, currency: "KES" }, null, { amount: 5, currency: "" }]).size,
    ).toBe(0);
  });

  it("orders lines by count, then KES, then code", () => {
    const lines = orderedCurrencyLines(
      sumByCurrency([
        { amount: 1, currency: "USD" },
        { amount: 1, currency: "KES" },
        { amount: 1, currency: "NGN" },
        { amount: 1, currency: "NGN" },
      ]),
    );
    expect(lines.map((l) => l.currency)).toEqual(["NGN", "KES", "USD"]);
  });
});

describe("dates", () => {
  it("reads a date-only value as a local day in any timezone", () => {
    for (const tz of ["America/Bogota", "Africa/Nairobi", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      expect(formatDay("2026-10-24", NOW, "en-GB")).toBe("24 Oct");
      expect(parseDay("2026-10-24")!.getDate()).toBe(24);
    }
  });

  it("shows the year only when it is not this year", () => {
    expect(formatDay("2025-10-24", NOW, "en-GB")).toBe("24 Oct 2025");
    expect(formatDay("2026-10-24", NOW, "en-GB")).toBe("24 Oct");
    expect(formatDay(null, NOW)).toBeNull();
    expect(formatDay("not a date", NOW)).toBeNull();
  });

  it("formats campaign ranges", () => {
    expect(formatRange("2026-11-03", "2026-11-30", NOW, "en-GB")).toBe("3 – 30 Nov");
    expect(formatRange("2026-10-28", "2026-11-03", NOW, "en-GB")).toBe("28 Oct – 3 Nov");
    expect(formatRange("2026-12-28", "2027-01-03", NOW, "en-GB")).toBe("28 Dec 2026 – 3 Jan 2027");
    expect(formatRange("2026-11-03", null, NOW, "en-GB")).toBe("From 3 Nov");
    expect(formatRange(null, "2026-11-30", NOW, "en-GB")).toBe("Ends 30 Nov");
    expect(formatRange(null, null, NOW)).toBeNull();
  });
});

describe("dueInfo follows the relay's deadline (end_date + T23:59:59Z)", () => {
  const end = "2026-10-24";
  const endMs = Date.parse("2026-10-24T23:59:59Z");
  it("counts days, then hours, then minutes", () => {
    expect(dueInfo(end, endMs - 4.5 * 86_400_000)).toEqual({ overdue: false, text: "4 days left" });
    expect(dueInfo(end, endMs - 47 * 3_600_000)).toEqual({ overdue: false, text: "47 hours left" });
    expect(dueInfo(end, endMs - 1.5 * 3_600_000)).toEqual({ overdue: false, text: "1 hour left" });
    expect(dueInfo(end, endMs - 60_000)).toEqual({ overdue: false, text: "Under 1 hour left" });
  });
  it("is overdue from the deadline, not from midnight UTC", () => {
    expect(dueInfo(end, Date.parse("2026-10-24T12:00:00Z"))!.overdue).toBe(false);
    expect(dueInfo(end, endMs)).toEqual({ overdue: true, text: "End date passed" });
    expect(campaignEnded(end, endMs + 1)).toBe(true);
    expect(campaignEnded(end, endMs - 1)).toBe(false);
  });
  it("has nothing to say without an end date", () => {
    expect(dueInfo(null, NOW)).toBeNull();
    expect(campaignEnded(null, NOW)).toBe(false);
  });
});

describe("relative times", () => {
  it("says when an invite was sent", () => {
    expect(sentAgo(new Date(NOW - 10 * 60_000).toISOString(), NOW, "en")).toBe("just now");
    expect(sentAgo(new Date(NOW - 5 * 3_600_000).toISOString(), NOW, "en")).toBe("5 hours ago");
    expect(sentAgo(new Date(NOW - 30 * 3_600_000).toISOString(), NOW, "en")).toBe("yesterday");
    expect(sentAgo(new Date(NOW - 3 * 86_400_000).toISOString(), NOW, "en")).toBe("3 days ago");
    expect(sentAgo("2026-09-01T10:00:00Z", NOW, "en-GB")).toBe("on 1 Sept");
    expect(sentAgo("garbage", NOW)).toBeNull();
  });
  it("says when data was last updated", () => {
    expect(relativeUpdated(NOW - 30_000, NOW, "en")).toBe("just now");
    expect(relativeUpdated(NOW - 5 * 60_000, NOW, "en")).toBe("5 minutes ago");
  });
});

describe("labels", () => {
  it("lists what to deliver with plurals", () => {
    expect(deliverablesLine({ photo: { count: 2, unit_rate: 5 } })).toBe("2 Photos");
    expect(
      deliverablesLine({ post: { count: 1, unit_rate: 5 }, reel: { count: 1, unit_rate: 5 } }),
    ).toBe("1 Reel · 1 Post");
    expect(deliverablesLine({ photo: { count: 0, unit_rate: 5 } })).toBeNull();
    expect(deliverablesLine(null)).toBeNull();
  });

  it("shows only a real 4-digit account tail", () => {
    expect(accountLabel({ bank_name: "M-PESA", type: "mobile_money", account_last4: "4821" })).toBe(
      "M-PESA •••• 4821",
    );
    expect(accountLabel({ bank_name: null, type: "mobile_money", account_last4: null })).toBe(
      "Mobile money",
    );
    expect(accountLabel({ bank_name: " ", type: "kepss", account_last4: "12" })).toBe(
      "Bank account",
    );
    expect(accountLabel(null)).toBe("your payout account");
  });

  it("makes brand initials", () => {
    expect(initials("Safari Sips")).toBe("SS");
    expect(initials("naivas")).toBe("N");
    expect(initials("")).toBeNull();
  });
});

describe("parseRateInput", () => {
  it("reads blank as not offered and strips thousands separators", () => {
    expect(parseRateInput("")).toEqual({ ok: true, value: null });
    expect(parseRateInput("  ")).toEqual({ ok: true, value: null });
    expect(parseRateInput("1,000")).toEqual({ ok: true, value: 1000 });
    expect(parseRateInput("12.50")).toEqual({ ok: true, value: 12.5 });
  });
  it("refuses 0, negatives, too many decimals and words", () => {
    for (const bad of ["0", "-5", "1.234", "abc", "1e3"])
      expect(parseRateInput(bad)).toEqual({ ok: false });
  });
});

describe("rates", () => {
  it("counts priced formats, ignoring 0 and null", async () => {
    const { RATE_FIELDS, pricedCount, ratesCurrencyLine } =
      await import("../../src/lib/collab/rates");
    expect(RATE_FIELDS.map(([t]) => t)).toEqual(["photo", "reel", "video", "post"]);
    const base = {
      photo_rate: 1000,
      reel_rate: 0,
      video_rate: null,
      post_rate: 50,
      currency: "USD" as const,
      pi_wallet_address: null,
      pi_wallet_network: "testnet" as const,
    };
    expect(pricedCount(base)).toBe(2);
    expect(pricedCount(null)).toBe(0);
    expect(ratesCurrencyLine("USD")).toBe("All rates are in US dollars (USD).");
    expect(ratesCurrencyLine("KES")).toBe("All rates are in Kenyan shillings (KES).");
  });
});

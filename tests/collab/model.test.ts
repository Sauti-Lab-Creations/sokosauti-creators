import { describe, expect, it } from "vitest";
import {
  adTermsOf,
  asBookings,
  asRateRow,
  bookingSignals,
  collabContextFor,
  rawRateCurrency,
} from "../../src/lib/collab/model";
import { relayBooking, relayList } from "./fixtures/collab";
import type { Json } from "../../src/lib/collab.shared";

const funded = relayBooking({ status: "in_progress" }, { status: "funded", amount_usd: 1000 });
const kes = relayBooking({
  status: "accepted",
  currency: "KES",
  budget: 10000,
  agreed_amount: 10000,
});
const odd = relayBooking({ status: "weird_status", currency: "kes " });
const LIST = relayList(funded, kes, odd);

describe("the collab model", () => {
  it("asRateRow forces USD and keeps only the rates", () => {
    const j = {
      ok: true,
      rates: {
        photo_rate: 1000,
        reel_rate: 0,
        video_rate: null,
        currency: "KES",
        payout_note: "x",
      },
    } as Json;
    expect(asRateRow(j)).toEqual({
      photo_rate: 1000,
      reel_rate: 0,
      video_rate: null,
      post_rate: null,
      currency: "USD",
    });
  });

  it("drops the retired story_rate from an old rate card", () => {
    const row = asRateRow({ ok: true, rates: { story_rate: 50, post_rate: 20 } } as Json);
    expect(row?.post_rate).toBe(20);
    expect(row && "story_rate" in row).toBe(false);
  });

  it("builds the CreatePostSheet collab context", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({
          status: "in_progress",
          deliverables_breakdown: {
            video: { count: 1, unit_rate: 5 },
            reel: { count: 1, unit_rate: 5 },
          },
        }),
      ),
    );
    expect(collabContextFor(b!)).toEqual({
      bookingId: b!.id,
      campaignCode: `SS-${b!.id.slice(0, 8).toUpperCase()}`,
      brandName: "Safari Sips",
      brandUsername: null,
      brandUserId: null,
      brandLogoUrl: null,
      contentType: "reel",
      allowedTypes: ["Reel", "Video"],
    });
  });

  it("takes the brand as SokoSauti names it (bookings.list `brand`), never the literal Brand", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({
          status: "in_progress",
          brand_name: "Brand",
          brand: {
            user_id: "brand-1",
            username: "kilimofresh",
            business_name: "Kilimo Fresh Ltd",
            logo_url: "https://cdn.test/k.png",
          },
          deliverables_breakdown: { reel: { count: 1, unit_rate: 5 } },
        }),
      ),
    );
    expect(collabContextFor(b!)).toMatchObject({
      brandName: "Kilimo Fresh Ltd",
      brandUsername: "kilimofresh",
      brandUserId: "brand-1",
      brandLogoUrl: "https://cdn.test/k.png",
    });
    const [unnamed] = asBookings(
      relayList(
        relayBooking({
          status: "in_progress",
          brand_name: "Brand",
          brand: {
            user_id: "brand-2",
            username: "duka_la_mama",
            business_name: null,
            logo_url: null,
          },
          deliverables_breakdown: { reel: { count: 1, unit_rate: 5 } },
        }),
      ),
    );
    expect(collabContextFor(unnamed!)).toMatchObject({
      brandName: "@duka_la_mama",
      brandUsername: "duka_la_mama",
    });
  });

  it("ignores a retired story key in an old booking", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({
          status: "completed",
          deliverables_breakdown: {
            story: { count: 2, unit_rate: 5 },
            reel: { count: 1, unit_rate: 5 },
          },
        }),
      ),
    );
    expect(b!.deliverables_breakdown).toEqual({ reel: { count: 1, unit_rate: 5, submitted: 0 } });
    expect(bookingSignals(b!).itemsRequired).toBe(1);
    expect(collabContextFor(b!).allowedTypes).toEqual(["Reel"]);
  });

  it("ignores retired post links in either relay shape", () => {
    const rows = asBookings(
      relayList(
        relayBooking({ status: "accepted", link_requirements: { instagram: 8, tiktok: 8 } }),
        relayBooking({
          status: "accepted",
          link_requirements: [{ platform: "story", required: 2, submitted: 1 }],
        }),
      ),
    );
    for (const b of rows) {
      expect("link_requirements" in b).toBe(false);
      expect(bookingSignals(b)).toMatchObject({ itemsRequired: 1, itemsRemaining: 1 });
    }
  });
});

describe("display-only additions", () => {
  const rows = asBookings(LIST);
  it("keeps the booking's own currency (asBookings still forces `currency` to USD)", () => {
    const k = rows.find((b) => b.id === kes.id)!;
    expect(k.currency).toBe("USD");
    expect(k.deal_currency).toBe("KES");
    expect(rows.find((b) => b.id === odd.id)!.deal_currency).toBe("KES");
    expect(rows.find((b) => b.id === funded.id)!.deal_currency).toBe("USD");
  });

  it("reads the rate card's own currency", () => {
    expect(rawRateCurrency({ ok: true, rates: { currency: "KES" } } as Json)).toBe("KES");
    expect(rawRateCurrency({ ok: true, rates: { currency: "usd" } } as Json)).toBe("USD");
    expect(rawRateCurrency({ ok: true, rates: null } as Json)).toBeNull();
    expect(rawRateCurrency(undefined)).toBeNull();
  });
});

describe("bookings.list's ad_terms (licence v2)", () => {
  const summary =
    "First paragraph of a licence, long enough to be one.\n\nSecond paragraph.\n\nThird.\n\nFourth.";
  const terms = (over: Record<string, Json> = {}) =>
    adTermsOf({ version: "v2", months: 12, summary, creator_accepted_at: null, ...over });

  it("reads whether the version is still the newest in force; a SokoSauti that doesn't say counts as current", () => {
    expect(terms({ current: true })?.current).toBe(true);
    expect(terms({ current: false })?.current).toBe(false);
    expect(terms()?.current).toBeNull();
    expect(terms({ current: "no" })?.current).toBeNull();
  });

  it("keeps the licence's paragraph breaks, trimming only its ends", () => {
    expect(adTermsOf({ version: "v2", months: 12, summary: `\n ${summary} \n` })?.summary).toBe(
      summary,
    );
    expect(terms()?.summary.split("\n\n")).toHaveLength(4);
  });

  it("passes the brand's SokoSauti Creators handle through on the booking", () => {
    const [b] = asBookings({
      bookings: [
        relayBooking({
          status: "pending",
          brand: {
            user_id: "u",
            username: "support",
            business_name: "SokoSauti Support",
            logo_url: null,
            profile_handle: "support",
          },
        }) as unknown as Json,
      ],
    } as Json);
    expect(b!.brand?.profile_handle).toBe("support");
  });
});

import { describe, expect, it } from "vitest";
import {
  asBookings,
  asRateRow,
  bookingSignals,
  collabContextFor,
  linkTargetsTotal,
  mergeEscrowState,
  parseLinkTargets,
  rawRateCurrency,
  type Booking,
} from "../../src/lib/collab/model";
import * as legacy from "./fixtures/legacyModel";
import {
  escrowState,
  push,
  relayBooking,
  relayList,
  stateMap,
  daysAgo,
  hoursAgo,
} from "./fixtures/collab";
import type { Json } from "../../src/lib/collab.shared";

/** The fields the redesign added; everything else must match the pre-move model exactly. */
const strip = (rows: Booking[]) =>
  rows.map(({ deal_currency: _d, link_targets: _l, ...rest }) => rest);

const funded = relayBooking({ status: "in_progress" }, { status: "funded", amount_usd: 1000 });
const released = relayBooking({ status: "completed" }, { status: "released", amount_usd: 1000 });
const kes = relayBooking({
  status: "accepted",
  currency: "KES",
  budget: 10000,
  agreed_amount: 10000,
  link_requirements: { instagram: 8, story: 2, tiktok: 8 },
});
const piRefunded = relayBooking(
  { status: "cancelled" },
  {
    status: "refunded",
    amount_pi: 11.5447,
    amount_usd: 1,
    creator_payout_pi: 10.9675,
    funded_at: daysAgo(30),
  },
);
const legacyArrayLinks = relayBooking({
  status: "accepted",
  link_requirements: [{ platform: "story", required: 2, submitted: 1 }],
});
const pending = relayBooking({ status: "pending" });
const noBudget = relayBooking({
  status: "accepted",
  budget: null,
  agreed_amount: null,
  start_date: null,
  end_date: null,
});
const odd = relayBooking({ status: "weird_status", currency: "kes " });
const LIST = relayList(funded, released, kes, piRefunded, legacyArrayLinks, pending, noBudget, odd);

const STATE = stateMap(
  escrowState(String(funded.id), [push.fiatFunded(950, 122550)]),
  escrowState(String(released.id), [
    push.fiatFunded(950, 122550, Date.parse(daysAgo(9))),
    push.released(0, Date.parse(hoursAgo(5))),
    push.payout("paid", Date.parse(hoursAgo(4)), 12255000),
  ]),
  escrowState(String(piRefunded.id), [push.piFunded(11.5447, 10.9675), push.refunded()]),
);

describe("the moved model is verbatim", () => {
  it("asBookings matches the pre-move parser on every field it had", () => {
    expect(strip(asBookings(LIST))).toEqual(legacy.asBookings(LIST));
  });

  it("mergeEscrowState matches the pre-move merge", () => {
    expect(strip(mergeEscrowState(asBookings(LIST), STATE))).toEqual(
      legacy.mergeEscrowState(legacy.asBookings(LIST), STATE),
    );
  });

  it("bookingSignals (and so derivePhase) gives the same phases", () => {
    const now = mergeEscrowState(asBookings(LIST), STATE).map((b) => bookingSignals(b));
    const before = legacy
      .mergeEscrowState(legacy.asBookings(LIST), STATE)
      .map((b: never) => legacy.bookingSignals(b));
    expect(now).toEqual(before);
  });

  it("asRateRow is unchanged, including the forced USD and the Pi wallet pass-through", () => {
    const j = {
      ok: true,
      rates: {
        photo_rate: 1000,
        reel_rate: 0,
        video_rate: null,
        currency: "KES",
        pi_wallet_address: "GABC",
        pi_wallet_network: "mainnet",
      },
    } as Json;
    expect(asRateRow(j)).toEqual(legacy.asRateRow(j));
    expect(asRateRow(j)?.currency).toBe("USD");
  });

  it("the CreatePostSheet collab context is built as before", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({
          status: "in_progress",
          deliverables_breakdown: {
            story: { count: 1, unit_rate: 5 },
            reel: { count: 1, unit_rate: 5 },
          },
        }),
      ),
    );
    expect(collabContextFor(b!)).toEqual({
      bookingId: b!.id,
      campaignCode: `SS-${b!.id.slice(0, 8).toUpperCase()}`,
      brandName: "Safari Sips",
      contentType: "reel",
      allowedTypes: ["Reel", "Video"],
    });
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

  it("parses link requirements in the object form SokoSauti stores", () => {
    const k = rows.find((b) => b.id === kes.id)!;
    expect(k.link_targets).toEqual([
      { platform: "instagram", required: 8 },
      { platform: "story", required: 2 },
      { platform: "tiktok", required: 8 },
    ]);
    expect(linkTargetsTotal(k)).toBe(18);
    // bookingSignals is untouched: it still only reads the array form.
    expect(bookingSignals(k).linksRequired).toBe(0);
  });

  it("parses the older array form and drops zero or invalid counts", () => {
    expect(rows.find((b) => b.id === legacyArrayLinks.id)!.link_targets).toEqual([
      { platform: "story", required: 2 },
    ]);
    expect(parseLinkTargets({ instagram: 0, story: -1, tiktok: "2" } as Json)).toEqual([
      { platform: "tiktok", required: 2 },
    ]);
    expect(parseLinkTargets(null)).toEqual([]);
  });

  it("reads the rate card's own currency", () => {
    expect(rawRateCurrency({ ok: true, rates: { currency: "KES" } } as Json)).toBe("KES");
    expect(rawRateCurrency({ ok: true, rates: { currency: "usd" } } as Json)).toBe("USD");
    expect(rawRateCurrency({ ok: true, rates: null } as Json)).toBeNull();
    expect(rawRateCurrency(undefined)).toBeNull();
  });
});

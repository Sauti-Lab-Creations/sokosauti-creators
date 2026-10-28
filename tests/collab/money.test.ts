import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BUCKET_OF, dealOf, moneySummary, shareOf, transferOf } from "../../src/lib/collab/money";
import { STAGES, type Stage } from "../../src/lib/collab/stage";
import { NOW, daysAgo, hoursAgo, push, relayBooking } from "./fixtures/collab";
import { itemFor } from "./fixtures/items";

// derivePhase reads Date.now() for "ended"; pin it to the fixtures' clock.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => vi.useRealTimers());

const at = (iso: string) => Date.parse(iso);
const paidKes = (minor: number, deal = 1000) =>
  itemFor(
    relayBooking(
      { status: "completed", budget: deal, agreed_amount: deal, end_date: "2026-10-01" },
      { status: "released" },
    ),
    [
      push.fiatFunded(950, 122550, at(daysAgo(20))),
      push.released(950, 122550, at(daysAgo(10))),
      push.payout("paid", at(daysAgo(10)), minor),
    ],
  );

describe("transferOf: the payout pair SokoSauti actually sent", () => {
  it("takes amount and currency from payout.updated, over the release's USD figure", () => {
    const i = paidKes(12255000);
    expect(i.stage).toBe("paid");
    expect(transferOf(i.b)).toEqual({ amount: 122550, currency: "KES" });
  });

  it("has nothing for awaiting_payout_account (the push carries no amount)", () => {
    const i = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(950, 122550),
      push.released(950, 122550),
      push.payout("awaiting_payout_account"),
    ]);
    // The release's payout figure stays on the row, but no transfer is under way yet.
    expect(i.b.payout).toMatchObject({ amount: 950, currency: "USD" });
    expect(transferOf(i.b)).toBeNull();
  });

  it("treats a paid transfer of 0 as not on record", () => {
    expect(transferOf(paidKes(0).b)).toBeNull();
  });
});

describe("shareOf: the creator's share, only where SokoSauti sent it", () => {
  it("reads creator_payout_usd from a fiat escrow.funded delivery for a USD deal", () => {
    const i = itemFor(relayBooking({ status: "in_progress" }, { status: "funded" }), [
      push.fiatFunded(950, 122550),
    ]);
    expect(i.stage).toBe("ready");
    expect(shareOf(i.b, i.s, i.stage)).toEqual({ amount: 950, currency: "USD" });
  });

  it("is never computed for a KES deal or outside the held stages", () => {
    const k = itemFor(
      relayBooking(
        { status: "in_progress", currency: "KES", budget: 10000, agreed_amount: 10000 },
        { status: "funded" },
      ),
      [push.fiatFunded(73.64, 9500)],
    );
    expect(shareOf(k.b, k.s, k.stage)).toBeNull();
    const i = itemFor(relayBooking({ status: "in_progress" }, { status: "funded" }), [
      push.fiatFunded(950, 122550),
    ]);
    expect(shareOf(i.b, i.s, "invite")).toBeNull();
  });
});

describe("dealOf", () => {
  it("uses the booking's own currency, never the forced USD", () => {
    const i = itemFor(
      relayBooking({ status: "accepted", currency: "KES", budget: 6000, agreed_amount: 6000 }),
    );
    expect(dealOf(i.b)).toEqual({ amount: 6000, currency: "KES" });
  });
  it("is missing without an amount", () => {
    const i = itemFor(relayBooking({ status: "accepted", budget: null, agreed_amount: null }));
    expect(dealOf(i.b)).toBeNull();
  });
});

describe("moneySummary", () => {
  const items = [
    paidKes(12255000),
    paidKes(6127500, 500),
    paidKes(0),
    // Held: one USD deal in review, one KES deal ready
    itemFor(relayBooking({ status: "completed" }, { status: "funded" }), [
      push.fiatFunded(950, 122550),
    ]),
    itemFor(
      relayBooking(
        { status: "in_progress", currency: "KES", budget: 10000, agreed_amount: 10000 },
        { status: "funded" },
      ),
      [push.fiatFunded(73.64, 9500)],
    ),
    // On the way: one known transfer, one queued with no amount
    itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(1900, 245100),
      push.released(1900, 245100, at(hoursAgo(6))),
      push.payout("processing", at(hoursAgo(5)), 24510000),
    ]),
    itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(950, 122550),
      push.released(950, 122550, at(hoursAgo(2))),
      push.payout("awaiting_payout_account", at(hoursAgo(2))),
    ]),
    // Not money: an invite and a refunded collab
    itemFor(relayBooking({ status: "pending" })),
    itemFor(relayBooking({ status: "cancelled" }, { status: "refunded" })),
  ];
  const m = moneySummary(items);

  it("adds paid transfers per currency and counts unknown amounts separately", () => {
    expect(m.paid.lines).toEqual([{ currency: "KES", sum: 183825, count: 2 }]);
    expect(m.paid.known).toBe(2);
    expect(m.paid.unknown).toBe(1);
  });

  it("never adds KES to USD", () => {
    expect(m.held.lines).toEqual([
      { currency: "KES", sum: 10000, count: 1 },
      { currency: "USD", sum: 1000, count: 1 },
    ]);
  });

  it("shows on-the-way sums only when every transfer is known", () => {
    expect(m.onTheWay.count).toBe(2);
    expect(m.onTheWay.lines).toBeNull();
  });

  it("counts every booking in at most one bucket", () => {
    const counted =
      m.paid.known +
      m.paid.unknown +
      m.held.count +
      m.onTheWay.count +
      m.blocked.needsAccount.length +
      m.blocked.needsAccountCheck +
      m.blocked.returned;
    const inABucket = items.filter((i) => BUCKET_OF[i.stage] != null).length;
    expect(counted).toBe(inABucket);
    expect(counted).toBe(7);
  });

  it("maps every stage to at most one bucket", () => {
    for (const s of Object.keys(STAGES) as Stage[]) expect(s in BUCKET_OF).toBe(true);
  });

  it("finds nothing to show for a creator with no money in play", () => {
    const empty = moneySummary([itemFor(relayBooking({ status: "pending" }))]);
    expect(empty.anyMoneyStage).toBe(false);
    expect(empty.paid.lines).toEqual([]);
  });
});

describe("fields an older sender still carries", () => {
  // Until SokoSauti ships its new wire format, relay rows and pushes carry
  // fields this app no longer reads. They change no stage and no amount.
  const stray = { legacy_amount: 11.5, legacy_payout: 10.9, network: "legacy" };

  it("a relay row with stray amounts is still a fiat deal, held at its deal value", () => {
    const i = itemFor(relayBooking({ status: "completed", ...stray }, { status: "funded" }), [
      push.fiatFunded(950, 122550),
    ]);
    expect(i.stage).toBe("in_review");
    expect(i.b.escrow).toMatchObject({ rail: "fiat", amount: 1000, creator_payout: 950 });
    expect(moneySummary([i]).held.lines).toEqual([{ currency: "USD", sum: 1000, count: 1 }]);
  });

  it("an old release push with no fiat figures keeps the funded payout and releases the collab", () => {
    const old = {
      event: "escrow.released",
      at: at(daysAgo(3)),
      body: {
        escrow_status: "released",
        escrow_funded: true,
        can_upload_deliverables: false,
        creator_state: "paid",
        auto: false,
        ...stray,
      },
    };
    const i = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(950, 122550, at(daysAgo(9))),
      old,
    ]);
    expect(i.stage).toBe("released");
    expect(i.s).toMatchObject({ rail: "paystack", currency: "USD", payout_amount: 950 });
    expect(i.b.escrow).toMatchObject({ amount: 1000, creator_payout: 950 });
  });

  it("an unfunded escrow still needs a payout account: only Paystack can fund", () => {
    const quoted = relayBooking({ status: "accepted", ...stray }, { status: "awaiting_funding" });
    expect(itemFor(quoted, [], { acct: "absent" }).stage).toBe("blocked_no_account");
  });
});

describe("the release push", () => {
  it("stores the payout in the deal's currency, never the other one", () => {
    const kes = itemFor(
      relayBooking(
        { status: "completed", currency: "KES", budget: 12900, agreed_amount: 12900 },
        { status: "released" },
      ),
      [push.fiatFunded(95, 12255, at(daysAgo(9))), push.released(95, 12255, at(daysAgo(3)), "KES")],
    );
    expect(kes.s).toMatchObject({ currency: "KES", payout_amount: 12255 });
    expect(kes.b.escrow).toMatchObject({
      currency: "KES",
      creator_payout: 12255,
      platform_fee: null,
    });
    const usd = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(950, 122550, at(daysAgo(9))),
      push.released(950, 122550, at(daysAgo(3))),
    ]);
    expect(usd.b.escrow).toMatchObject({ currency: "USD", creator_payout: 950, platform_fee: 50 });
  });
});

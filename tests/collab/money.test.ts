import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BUCKET_OF,
  dealOf,
  displayRail,
  moneySummary,
  piPaidOf,
  shareOf,
  transferOf,
} from "../../src/lib/collab/money";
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
      push.released(0, at(daysAgo(10))),
      push.payout("paid", at(daysAgo(10)), minor),
    ],
  );

describe("transferOf: the payout pair SokoSauti actually sent", () => {
  it("takes amount and currency from payout.updated, after a fiat release pushed creator_payout_pi: 0", () => {
    const i = paidKes(12255000);
    expect(i.stage).toBe("paid");
    expect(transferOf(i.b)).toEqual({ amount: 122550, currency: "KES" });
  });

  it("has nothing for awaiting_payout_account (the push carries no amount)", () => {
    const i = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(950, 122550),
      push.released(0),
      push.payout("awaiting_payout_account"),
    ]);
    // The stale numbers left on the row (USD 0 from the release) must not be shown.
    expect(i.b.payout?.amount).toBe(0);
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

  it("is gone after the brand-side escrow sync re-pushes Pi numbers", () => {
    const i = itemFor(relayBooking({ status: "in_progress" }, { status: "funded" }), [
      push.fiatFunded(950, 122550),
      // A fiat escrow has no Pi amount, so the sync sends amount_pi: 0 and creator_payout_pi: 0.
      push.escrowSync(0, 0),
    ]);
    expect(shareOf(i.b, i.s, i.stage)).toBeNull();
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

  it("reads the Pi share on the Pi rail", () => {
    const i = itemFor(
      relayBooking(
        { status: "in_progress" },
        { status: "funded", amount_pi: 11.5, creator_payout_pi: 10.9 },
      ),
      [push.piFunded(11.5, 10.9)],
    );
    expect(displayRail(i.b, i.s)).toBe("pi");
    expect(shareOf(i.b, i.s, i.stage)).toEqual({ amount: 10.9, currency: "PI" });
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

describe("Pi rail detection", () => {
  it("reads a webhook rail of testnet/mainnet as Pi (railOf reads it as fiat)", () => {
    const i = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.piFunded(11.5447, 10.9675, at(daysAgo(30))),
      push.released(10.9675, at(daysAgo(20))),
    ]);
    expect(i.b.escrow?.rail).toBe("fiat");
    expect(displayRail(i.b, i.s)).toBe("pi");
    expect(i.stage).toBe("paid_pi");
  });
});

describe("a fiat escrow stays fiat after the brand-side sync", () => {
  it("does not read the sync's network as a Pi rail without a Pi amount", () => {
    // collab-escrow-sync re-pushes funded / release_pending escrows only.
    const i = itemFor(relayBooking({ status: "in_progress" }, { status: "funded" }), [
      push.fiatFunded(950, 122550, at(daysAgo(3))),
      push.escrowSync(0, 0, at(daysAgo(1))),
    ]);
    expect(i.s?.rail).toBe("testnet");
    expect(displayRail(i.b, i.s)).toBe("fiat");
    expect(i.stage).toBe("ready");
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
      push.released(0, at(hoursAgo(6))),
      push.payout("processing", at(hoursAgo(5)), 24510000),
    ]),
    itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.fiatFunded(950, 122550),
      push.released(0, at(hoursAgo(2))),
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
      m.piPaid +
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

  it("keeps Pi out of the hero", () => {
    const pi = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.piFunded(11.5447, 10.9675, NOW - 30 * 86_400_000),
      push.released(10.9675, NOW - 20 * 86_400_000),
    ]);
    const s = moneySummary([pi]);
    expect(s.piPaid).toBe(1);
    expect(s.paid.lines).toEqual([]);
    expect(s.piCollabs).toBe(1);
  });
});

describe("Pi collabs the relay knows about but the webhook missed", () => {
  // SokoSauti's real shape: a Pi testnet escrow released and paid, whose
  // escrow.funded push was never stored, so the state row has rail null and
  // raw = the escrow.released body. The relay row still carries the Pi numbers.
  const piRelease = () =>
    relayBooking(
      { status: "completed", budget: 1, agreed_amount: 1, end_date: "2026-10-01" },
      { status: "released", amount_pi: 10.9493, creator_payout_pi: 10.4018 },
    );
  const releasedPush = {
    event: "escrow.released",
    at: at(daysAgo(10)),
    body: {
      escrow_status: "released",
      escrow_funded: true,
      can_upload_deliverables: false,
      creator_state: "paid",
      creator_payout_pi: 10.4018,
      platform_fee_pi: 0.5475,
      auto: false,
    },
  };

  it("reads as paid in Pi, with the Pi payout, from the state row's escrow.released body", () => {
    const i = itemFor(piRelease(), [releasedPush]);
    expect(i.s?.rail).toBeNull();
    expect(i.b.escrow?.rail).toBe("fiat");
    expect(displayRail(i.b, i.s)).toBe("pi");
    expect(i.stage).toBe("paid_pi");
    expect(piPaidOf(i.b, i.s)).toEqual({ amount: 10.4018, currency: "PI" });
    const m = moneySummary([i]);
    expect([m.piPaid, m.paid.lines.length, m.piCollabs]).toEqual([1, 0, 1]);
  });

  it("reads as paid in Pi from the relay row alone, with no state row at all", () => {
    const i = itemFor(piRelease());
    expect(i.s).toBeNull();
    expect(i.stage).toBe("paid_pi");
    expect(piPaidOf(i.b, i.s)).toEqual({ amount: 10.4018, currency: "PI" });
  });

  it("never reads an unfunded Pi quote as Pi: only Paystack can fund, so the account is needed", () => {
    const quoted = relayBooking(
      { status: "accepted" },
      { status: "awaiting_funding", amount_pi: 46.1521, creator_payout_pi: 43.8445 },
    );
    const i = itemFor(quoted, [], { acct: "absent" });
    expect(displayRail(i.b, i.s)).toBe("fiat");
    expect(i.stage).toBe("blocked_no_account");
  });

  it("a Paystack escrow (relay sends escrow_amount_pi 0) stays fiat", () => {
    const i = itemFor(relayBooking({ status: "completed" }, { status: "released" }), [
      push.released(0, at(daysAgo(3))),
    ]);
    expect(displayRail(i.b, i.s)).toBe("fiat");
    expect(i.stage).toBe("released");
  });

  it("keeps a Pi collab's escrow out of the held money total", () => {
    const inReview = itemFor(
      relayBooking(
        { status: "completed", budget: 1, agreed_amount: 1 },
        { status: "funded", amount_pi: 10.9, creator_payout_pi: 10.4 },
      ),
      [push.piFunded(10.9, 10.4)],
    );
    expect(inReview.stage).toBe("in_review");
    const m = moneySummary([inReview, paidKes(12255000)]);
    expect(m.held.lines).toEqual([]);
    expect(m.held.count).toBe(0);
    expect(m.piHeld).toBe(1);
    expect(m.anyMoneyStage).toBe(true);
  });
});

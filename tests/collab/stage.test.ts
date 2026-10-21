import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  STAGES,
  brandName,
  canAddLinks,
  collabTitle,
  defaultTab,
  groupCollabs,
  linkSummary,
  setupState,
  summaryLine,
} from "../../src/lib/collab/stage";
import { listingGaps } from "../../src/lib/billing/listing-readiness";
import { NOW, day, daysAgo, hoursAgo, push, relayBooking } from "./fixtures/collab";
import { itemFor, progress } from "./fixtures/items";
import type { Json } from "../../src/lib/collab.shared";

// derivePhase reads Date.now() for "ended"; pin it to the fixtures' clock.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => vi.useRealTimers());

const at = (iso: string) => Date.parse(iso);
const funded = (o: Record<string, unknown> = {}) =>
  relayBooking({ status: "in_progress", ...o }, { status: "funded" });
const released = (o: Record<string, unknown> = {}) =>
  relayBooking({ status: "completed", end_date: day(-3), ...o }, { status: "released" });
const fiatRelease = (hours = 30) => [
  push.fiatFunded(950, 122550, at(daysAgo(9))),
  push.released(0, at(hoursAgo(hours))),
];

describe("collabStage: one stage per booking, first match wins", () => {
  it("invites, and invites whose dates have passed", () => {
    expect(itemFor(relayBooking({ status: "pending" })).stage).toBe("invite");
    expect(itemFor(relayBooking({ status: "pending", end_date: day(-1) })).stage).toBe(
      "invite_expired",
    );
  });

  it("closed collabs", () => {
    expect(itemFor(relayBooking({ status: "declined" })).stage).toBe("declined");
    expect(itemFor(relayBooking({ status: "cancelled" }, { status: "refunded" })).stage).toBe(
      "refunded",
    );
    expect(itemFor(relayBooking({ status: "cancelled", cancelled_by: "brand" })).stage).toBe(
      "cancelled",
    );
    expect(itemFor(relayBooking({ status: "accepted", end_date: day(-30) })).stage).toBe(
      "ended_unfunded",
    );
  });

  it("ready to deliver, and in review once SokoSauti marked the booking completed", () => {
    expect(itemFor(funded()).stage).toBe("ready");
    // derivePhase still says "ready" here; uploads are closed (409), so it shows as in review.
    expect(itemFor(relayBooking({ status: "completed" }, { status: "funded" })).stage).toBe(
      "in_review",
    );
  });

  it("post links missing after the last upload, and only while links are known", () => {
    const row = relayBooking(
      { status: "completed", link_requirements: { story: 1 } },
      { status: "funded" },
    );
    expect(itemFor(row, [], { links: progress(1, 0) }).stage).toBe("links_missing");
    expect(itemFor(row, [], { links: progress(1, 1) }).stage).toBe("in_review");
    // Loading or failed links.list never raises a false alarm.
    expect(itemFor(row, [], { links: null }).stage).toBe("in_review");
  });

  it("approved and releasing (escrow release_pending)", () => {
    expect(
      itemFor(relayBooking({ status: "completed" }, { status: "release_pending" })).stage,
    ).toBe("approved_releasing");
  });

  it("brands can't pay in until a payout account exists (fiat only)", () => {
    const row = relayBooking({ status: "accepted" }, { status: "awaiting_funding" });
    expect(itemFor(row, [], { acct: "absent" }).stage).toBe("blocked_no_account");
    expect(itemFor(row, [], { acct: "present" }).stage).toBe("awaiting_funding");
    // A failed account check is never treated as "no account".
    expect(itemFor(row, [], { acct: "error" }).stage).toBe("awaiting_funding");
  });

  it("payout statuses", () => {
    const awaiting = [...fiatRelease(), push.payout("awaiting_payout_account")];
    expect(itemFor(released(), awaiting, { acct: "present" }).stage).toBe("queued");
    expect(itemFor(released(), awaiting, { acct: "absent" }).stage).toBe("needs_account");
    expect(itemFor(released(), awaiting, { acct: "error" }).stage).toBe("needs_account_check");
    expect(itemFor(released(), [...fiatRelease(), push.payout("processing", NOW, 100)]).stage).toBe(
      "sending",
    );
    expect(
      itemFor(released(), [...fiatRelease(), push.payout("otp_required", NOW, 100)]).stage,
    ).toBe("sending");
    expect(itemFor(released(), [...fiatRelease(), push.payout("failed", NOW, 100)]).stage).toBe(
      "delayed",
    );
    expect(itemFor(released(), [...fiatRelease(), push.payout("reversed", NOW, 100)]).stage).toBe(
      "returned",
    );
    expect(itemFor(released(), [...fiatRelease(), push.payout("paid", NOW, 100)]).stage).toBe(
      "paid",
    );
  });

  it("released with no payout update: preparing for a day, then just released", () => {
    expect(itemFor(released(), fiatRelease(3)).stage).toBe("payout_preparing");
    expect(itemFor(released(), fiatRelease(30)).stage).toBe("released");
  });

  it("puts every stage in exactly one tab", () => {
    for (const info of Object.values(STAGES))
      expect(["todo", "waiting", "done"]).toContain(info.tab);
  });
});

describe("tabs", () => {
  const items = [
    itemFor(relayBooking({ status: "pending", created_at: daysAgo(1) })),
    itemFor(relayBooking({ status: "pending", created_at: daysAgo(3) })),
    itemFor(funded({ end_date: day(9) })),
    itemFor(funded({ end_date: day(2) })),
    itemFor(released(), [...fiatRelease(), push.payout("reversed", NOW, 100)]),
    itemFor(relayBooking({ status: "accepted" }, { status: "awaiting_funding" })),
    itemFor(relayBooking({ status: "declined", updated_at: daysAgo(9) })),
    itemFor(relayBooking({ status: "cancelled", updated_at: daysAgo(2) }, { status: "refunded" })),
  ];
  const g = groupCollabs(items);

  it("counts equal the cards shown and add up to every booking", () => {
    expect(g.todo.length + g.waiting.length + g.done.length).toBe(items.length);
    expect([g.todo.length, g.waiting.length, g.done.length]).toEqual([5, 1, 2]);
  });

  it("ranks To do by money at stake, then soonest deadline; invites oldest first", () => {
    expect(g.todo.map((i) => i.stage)).toEqual(["returned", "ready", "ready", "invite", "invite"]);
    expect(g.todo[1]!.b.end_date).toBe(day(2));
    expect(g.todo[3]!.b.created_at).toBe(daysAgo(3));
  });

  it("sorts Done by last update, newest first", () => {
    expect(g.done.map((i) => i.stage)).toEqual(["refunded", "declined"]);
  });

  it("picks the first non-empty tab and summarises", () => {
    expect(defaultTab(g)).toBe("todo");
    expect(defaultTab({ todo: [], waiting: [], done: g.done })).toBe("done");
    expect(summaryLine(g)).toBe("5 to do · 1 waiting");
    expect(summaryLine({ todo: [], waiting: g.waiting, done: [] })).toBe(
      "All caught up · 1 waiting",
    );
    expect(summaryLine({ todo: [], waiting: [], done: g.done })).toBe("All caught up");
    expect(summaryLine({ todo: [], waiting: [], done: [] })).toBe(
      "Get booked by brands. Get paid to M-Pesa or bank.",
    );
  });
});

describe("post links", () => {
  it("offers Add post links only while link.submit is accepted", () => {
    const accepted = itemFor(funded({ link_requirements: { story: 1 } }));
    const completed = itemFor(
      relayBooking({ status: "completed", link_requirements: { story: 1 } }, { status: "funded" }),
    );
    expect(canAddLinks(accepted.b)).toBe(true);
    expect(canAddLinks(completed.b)).toBe(false);
    expect(canAddLinks(itemFor(funded()).b)).toBe(false);
  });

  it("reads links.list rows, ignoring urls", () => {
    const j = {
      ok: true,
      links: [
        {
          platform: "instagram",
          required: 2,
          submitted: 1,
          remaining: 1,
          urls: [{ id: "x", url: "https://instagram.com/p/x" }],
        },
        { platform: "story", required: 1, submitted: 0, remaining: 1, urls: [] },
      ],
    } as Json;
    expect(linkSummary(j)).toEqual({
      required: 3,
      submitted: 1,
      remaining: 2,
      platforms: [
        { platform: "instagram", required: 2, submitted: 1 },
        { platform: "story", required: 1, submitted: 0 },
      ],
    });
    expect(linkSummary(null)).toBeNull();
  });
});

describe("names and titles", () => {
  it("treats the relay's literal 'Brand' as missing and falls back to pushed names", () => {
    const anon = itemFor(relayBooking({ status: "pending" }, null, { business_name: null }));
    expect(anon.b.brand_name).toBe("Brand");
    expect(brandName(anon.b, anon.s)).toBeNull();
    const pushed = itemFor(
      relayBooking({ status: "in_progress" }, { status: "funded" }, { business_name: null }),
      [{ event: "escrow.funded", body: { brand_company: "Zuri Beauty", escrow_status: "funded" } }],
    );
    expect(brandName(pushed.b, pushed.s)).toBe("Zuri Beauty");
  });

  it("titles a collab by campaign, brief, or what to deliver", () => {
    const i = itemFor(relayBooking({ status: "pending", brief: "\n  Glow serum launch\nMore" }));
    expect(collabTitle(i.b, null)).toBe("Glow serum launch");
    const blank = itemFor(relayBooking({ status: "pending", brief: "   " }));
    expect(collabTitle(blank.b, null)).toBe("1 Reel");
  });
});

describe("setupState", () => {
  const complete = {
    display_name: "A",
    avatar_url: "x",
    bio: "x".repeat(40),
    niche: "n",
    region: "r",
    city: "c",
    languages: ["en"],
  };
  it("never shows a loading or failed step as open", () => {
    const s = setupState({
      rates: "loading",
      priced: 0,
      acct: "loading",
      gaps: listingGaps(complete),
    });
    expect(s.open).toEqual([]);
    expect(s.done).toBe(1);
    expect(setupState({ rates: "error", priced: 0, acct: "error", gaps: [] }).open).toEqual([]);
  });
  it("lists the open steps in order", () => {
    const s = setupState({ rates: "ready", priced: 0, acct: "absent", gaps: listingGaps({}) });
    expect(s.open.map((x) => x.key)).toEqual(["rates", "payout", "directory"]);
    expect(setupState({ rates: "ready", priced: 5, acct: "present", gaps: [] }).allDone).toBe(true);
  });
});

describe("the end date follows SokoSauti's deadline (23:59:59 UTC), not derivePhase's midnight", () => {
  // NOW is 06:00 UTC (09:00 in Nairobi) on 2026-10-20.
  const unfunded = (end: string) =>
    relayBooking({ status: "accepted", end_date: end }, { status: "awaiting_funding" });

  it("waits for funding all through the last day", () => {
    const i = itemFor(unfunded(day(0)));
    expect(i.stage).toBe("awaiting_funding");
    expect(STAGES[i.stage].tab).toBe("waiting");
    expect(itemFor(unfunded(day(0)), [], { acct: "absent" }).stage).toBe("blocked_no_account");
  });

  it("ends the day after", () => {
    expect(itemFor(unfunded(day(-1))).stage).toBe("ended_unfunded");
  });
});

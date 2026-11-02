import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  brandApproved,
  cardLabel,
  cardView,
  cancelReasonCopy,
  detailView,
  howPayoutsWork,
  railLabel,
  withQuietAccount,
} from "../../src/lib/collab/view";
import { displayUrl, profileLinkFor } from "../../src/lib/collab/share";
import { MPESA, NOW, day, daysAgo, hoursAgo, push, relayBooking } from "./fixtures/collab";
import { itemFor } from "./fixtures/items";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => vi.useRealTimers());

const at = (iso: string) => Date.parse(iso);
const ctx = { now: NOW, acct: "present" as const, account: MPESA };

describe("card copy", () => {
  it("an invite: offer, dates, the reply nudge, accept and decline", () => {
    const v = cardView(
      itemFor(
        relayBooking(
          {
            status: "pending",
            budget: 2000,
            agreed_amount: 2000,
            created_at: daysAgo(3),
            start_date: "2026-11-03",
            end_date: "2026-11-30",
          },
          null,
          { business_name: "Zuri Beauty" },
        ),
      ),
      ctx,
    );
    expect(v.amount).toEqual({ text: "$2,000", label: "Offer" });
    expect(v.dates).toMatch(/^(3 – 30 Nov|Nov 3 – 30)$/);
    expect(v.status).toBe("New invite · Sent 3 days ago");
    expect(v.details).toEqual(["Zuri Beauty has been waiting 3 days for your reply."]);
    expect([v.primary, v.secondary]).toEqual(["accept", "decline"]);
    expect(v.rail).toEqual({ step: 1, paid: false });
  });

  it("changes requested: the brand's words, and that the changes go up as a new post (licence v2)", () => {
    const changes = (feedback: string | null) =>
      cardView(
        itemFor(
          relayBooking(
            {
              status: "in_progress",
              end_date: day(4),
              deliverables: [
                { id: "d1", content_type: "reel", status: "revision_requested", feedback },
              ],
            },
            { status: "funded" },
          ),
        ),
        ctx,
      );
    const v = changes("Show the label on the jar");
    expect(v.stage).toBe("changes");
    expect(v.status).toMatch(/^Changes requested · (4|5) days left$/);
    expect(v.quote).toBe("Show the label on the jar");
    expect(v.details).toEqual([
      "You can post your changes as a new post. Your first post stays up unless you delete it.",
    ]);
    expect(v.primary).toBe("upload_changes");
    expect(changes(null).details).toEqual([
      "Safari Sips asked for changes.",
      "You can post your changes as a new post. Your first post stays up unless you delete it.",
    ]);
  });

  it("a fresh invite does not nag", () => {
    const v = cardView(itemFor(relayBooking({ status: "pending", created_at: hoursAgo(5) })), ctx);
    expect(v.details).toEqual(["Safari Sips is waiting for your reply."]);
  });

  it("ready: the creator's share, time left and upload", () => {
    const i = itemFor(
      relayBooking(
        {
          status: "in_progress",
          end_date: day(4),
          deliverables_breakdown: { reel: { count: 1, unit_rate: 500 } },
        },
        { status: "funded" },
      ),
      [push.fiatFunded(950, 122550)],
    );
    const v = cardView(i, ctx);
    expect(v.amount).toEqual({ text: "$950", label: "Your share" });
    expect(v.deliverables).toBe("1 Video");
    expect(v.status).toMatch(/^Ready to deliver · (4|5) days left$/);
    expect(v.details).toHaveLength(1);
    expect([v.primary, v.secondary]).toEqual(["upload", null]);
  });

  it("overdue: warns with the real refund rule", () => {
    const v = cardView(
      itemFor(relayBooking({ status: "in_progress", end_date: day(-1) }, { status: "funded" })),
      ctx,
    );
    expect(v.tone).toBe("warning");
    expect(v.status).toBe("End date passed · upload now");
    expect(v.details[0]).toBe(
      "If anything is missing when SokoSauti settles, Safari Sips is refunded.",
    );
  });

  it("in review once uploads are closed: no upload button", () => {
    const v = cardView(
      itemFor(relayBooking({ status: "completed", end_date: "2026-10-30" }, { status: "funded" })),
      ctx,
    );
    expect(v.stage).toBe("in_review");
    expect(v.primary).toBeNull();
    expect(v.details[0]).toMatch(
      /^If they don't reply, you're paid automatically after (30 Oct|Oct 30)\.$/,
    );
  });

  it("sending: the transfer amount and where it goes", () => {
    const i = itemFor(
      relayBooking({ status: "completed", end_date: day(-3) }, { status: "released" }),
      [
        push.fiatFunded(950, 122550, at(daysAgo(9))),
        push.released(950, 122550, at(hoursAgo(5))),
        push.payout("processing", at(hoursAgo(4)), 12255000),
      ],
    );
    const v = cardView(i, ctx);
    expect(v.amount).toEqual({ text: "KSh 122,550", label: "Sending" });
    expect(v.details).toEqual(["On its way to M-PESA •••• 4821."]);
  });

  it("never shows $0 or a made-up amount", () => {
    const i = itemFor(
      relayBooking({ status: "completed", end_date: day(-3) }, { status: "released" }),
      [
        push.fiatFunded(950, 122550, at(daysAgo(20))),
        push.released(950, 122550, at(daysAgo(10))),
        push.payout("paid", at(daysAgo(10)), 0),
      ],
    );
    const v = cardView(i, ctx);
    expect(v.stage).toBe("paid");
    expect(v.amount).toBeNull();
    expect(v.doneAmount).toBeNull();
    const d = detailView(i, ctx);
    expect(d.money.find((r) => r.label === "Payout")?.value).toBe("Paid · Amount not on record");
    const zero = cardView(
      itemFor(
        relayBooking(
          { status: "accepted", budget: 0, agreed_amount: 0 },
          { status: "awaiting_funding" },
        ),
      ),
      ctx,
    );
    expect(zero.amount).toBeNull();
  });

  it("a brand with no name reads as a SokoSauti brand, with a briefcase", () => {
    const v = cardView(
      itemFor(
        relayBooking({ status: "pending", created_at: hoursAgo(5) }, null, { business_name: null }),
      ),
      ctx,
    );
    expect(v.brandTitle).toBe("A SokoSauti brand");
    expect(v.initials).toBeNull();
    expect(v.details).toEqual(["The brand is waiting for your reply."]);
  });

  it("Done rows: Paid with the transfer, released without a payout update, cancelled by the brand", () => {
    const paid = cardView(
      itemFor(relayBooking({ status: "completed", end_date: day(-20) }, { status: "released" }), [
        push.fiatFunded(950, 122550, at(daysAgo(20))),
        push.released(950, 122550, at(daysAgo(10))),
        push.payout("paid", at(daysAgo(10)), 12255000),
      ]),
      ctx,
    );
    expect([paid.doneStatus, paid.doneAmount]).toEqual(["Paid", "KSh 122,550"]);
    const released = cardView(
      itemFor(relayBooking({ status: "completed", end_date: day(-25) }, { status: "released" }), [
        push.fiatFunded(950, 122550, at(daysAgo(30))),
        push.released(950, 122550, at(daysAgo(20))),
      ]),
      ctx,
    );
    // The release's payout figure is not a transfer, so a Done row shows no amount for it.
    expect([released.stage, released.doneStatus, released.doneAmount]).toEqual([
      "released",
      "Payment released",
      null,
    ]);
    const cancelled = cardView(
      itemFor(relayBooking({ status: "cancelled", cancelled_by: "brand" })),
      ctx,
    );
    expect(cancelled.doneStatus).toBe("Cancelled by Safari Sips");
  });

  it("labels the rail", () => {
    expect(railLabel({ step: 3, paid: false })).toBe("Step 3 of 5: Deliver");
    expect(railLabel({ step: 5, paid: true })).toBe("Paid");
  });
});

describe("detail sheet", () => {
  it("money, dates and what to deliver for a ready collab", () => {
    const i = itemFor(
      relayBooking(
        {
          status: "in_progress",
          deliverables_breakdown: {
            reel: { count: 1, unit_rate: 1000 },
            photo: { count: 2, unit_rate: 0 },
          },
        },
        { status: "funded", funded_at: daysAgo(2) },
      ),
      [push.fiatFunded(950, 122550, at(daysAgo(2)))],
    );
    const d = detailView(i, ctx);
    expect(d.money).toEqual([
      { label: "Deal value", value: "$1,000" },
      { label: "Your share, after the 5% fee", value: "$950" },
      { label: "Held by SokoSauti since", value: expect.stringMatching(/18 Oct|Oct 18/) },
    ]);
    expect(d.deliver).toEqual([
      { label: "Photo", value: "2" },
      { label: "Video", value: "1 · $1,000 each" },
    ]);
    expect(d.campaignId).toMatch(/^SS-[0-9A-F]{8}$/);
  });

  it("explains a refund in plain words", () => {
    expect(cancelReasonCopy("campaign_ended_without_delivery", "the brand")).toBe(
      "The end date passed before everything was delivered, so the brand was refunded.",
    );
    expect(cancelReasonCopy("cancelled_by_brand", "Zuri")).toBe("This collab was cancelled.");
    expect(cancelReasonCopy("Budget moved to Q1", "Zuri")).toBe(
      "Reason from Zuri: “Budget moved to Q1”",
    );
    expect(cancelReasonCopy(null, "Zuri")).toBeNull();
  });

  it("says how payouts work", () => {
    const steps = howPayoutsWork("the brand");
    expect(steps[0]).toBe(
      "The brand pays the full deal into escrow before you start. SokoSauti holds it.",
    );
    expect(steps[2]).toBe(
      "When the brand approves, you get 95% to your M-Pesa or bank. SokoSauti keeps 5%.",
    );
  });
});

describe("share link", () => {
  it("gives a verified, listed Premium creator the booking link", () => {
    const l = profileLinkFor(
      { handle: "@Amani_Creates ", verified: true, is_premium: true },
      "listed",
    );
    expect(l).toEqual({
      kind: "booking",
      url: "https://www.sokosauti.com/dashboard/digital-creators/@amani_creates",
      display: "sokosauti.com/…/@amani_creates",
    });
  });
  it("falls back to the public profile, and to nothing without a handle", () => {
    expect(
      profileLinkFor({ handle: "amani", verified: true, is_premium: true }, "pending")?.url,
    ).toBe("https://creators.sokosauti.com/c/amani");
    expect(profileLinkFor({ handle: "  ", verified: true, is_premium: true }, "listed")).toBeNull();
  });
  it("middle-truncates long links", () => {
    expect(
      displayUrl("https://www.sokosauti.com/dashboard/digital-creators/@a-very-long-handle-name"),
    ).toBe("sokosauti.com/…/@a-very-long-handle-name");
  });
});

describe("copy matches what the data shows", () => {
  it("says the real deadline: upload everything by the end date", () => {
    const v = cardView(
      itemFor(
        relayBooking({ status: "in_progress", end_date: "2026-10-24" }, { status: "funded" }),
      ),
      ctx,
    );
    expect(v.details[0]).toMatch(/^Upload everything by (24 Oct|Oct 24)\.$/);
  });

  it("says approved only when the brand approved; an automatic release is just released", () => {
    const awaiting = (auto: boolean) =>
      itemFor(relayBooking({ status: "completed", end_date: day(-3) }, { status: "released" }), [
        push.fiatFunded(950, 122550, at(daysAgo(9))),
        {
          ...push.released(950, 122550, at(hoursAgo(5))),
          body: { ...push.released(950, 122550).body, auto },
        },
      ]);
    const byBrand = awaiting(false);
    const automatic = awaiting(true);
    expect(byBrand.stage).toBe("payout_preparing");
    expect(brandApproved(byBrand)).toBe(true);
    expect(brandApproved(automatic)).toBe(false);
    expect(cardView(byBrand, ctx).status).toBe("Approved · preparing your payout");
    expect(cardView(automatic, ctx).status).toBe("Payment released · preparing your payout");
    expect(detailView(automatic, ctx).money.map((r) => r.label)).toContain("Payment released");
    // Once a payout update replaces the release in the stored row, the flag is gone.
    const queuedAt = (acct: "present" | "absent") =>
      itemFor(
        relayBooking({ status: "completed", end_date: day(-3) }, { status: "released" }),
        [
          push.fiatFunded(950, 122550, at(daysAgo(9))),
          push.released(950, 122550, at(hoursAgo(5))),
          push.payout("awaiting_payout_account", at(hoursAgo(4))),
        ],
        { acct },
      );
    expect(cardView(queuedAt("present"), ctx).status).toBe("Payment released · payout queued");
    expect(cardView(queuedAt("absent"), { ...ctx, acct: "absent", account: null }).status).toBe(
      "Payment released · add M-Pesa or bank to get paid",
    );
  });

  it("an unfunded collab that ended: no claim about the work", () => {
    const d = detailView(
      itemFor(relayBooking({ status: "in_progress", end_date: "2026-06-30" })),
      ctx,
    );
    expect(d.card.stage).toBe("ended_unfunded");
    expect(d.notes).toEqual([expect.stringMatching(/^Safari Sips didn't fund this collab by /)]);
    expect(d.notes[0]).not.toContain("No work was due");
  });

  it("asks for M-Pesa or bank, without jargon, when a brand can't pay in", () => {
    const v = cardView(
      itemFor(relayBooking({ status: "accepted" }, { status: "awaiting_funding" }), [], {
        acct: "absent",
      }),
      { ...ctx, acct: "absent", account: null },
    );
    expect(v.status).toBe("Add M-Pesa or bank so Safari Sips can pay you");
    expect(v.details).toEqual(["Safari Sips can't pay in until you add where you get paid."]);
  });

  it("an old booking's post links and Story line are not shown", () => {
    const i = itemFor(
      relayBooking(
        {
          status: "completed",
          link_requirements: { story: 1 },
          end_date: "2026-10-30",
          deliverables_breakdown: {
            reel: { count: 1, unit_rate: 500 },
            story: { count: 1, unit_rate: 500 },
          },
        },
        { status: "funded" },
      ),
    );
    const d = detailView(i, ctx);
    expect(d.card.stage).toBe("in_review");
    expect(d.card.status).toBe("With Safari Sips for review");
    expect(d.card.deliverables).toBe("1 Video");
    expect(d.deliver).toEqual([{ label: "Video", value: "1 · $500 each" }]);
    expect(JSON.stringify(d)).not.toMatch(/post link|story/i);
  });

  it("an expired invite can be declined from its sheet", () => {
    const i = itemFor(relayBooking({ status: "pending", end_date: day(-2) }));
    const d = detailView(i, ctx);
    expect(d.card.stage).toBe("invite_expired");
    expect([d.card.primary, d.card.secondary]).toEqual([null, "decline"]);
    expect(d.card.doneStatus).toBe("Invite expired · not answered");
    expect(d.notes[0]).toBe(
      "The campaign dates have passed. Decline it so Safari Sips knows you won't take it on.",
    );
  });

  it("gives every Done row its campaign dates", () => {
    const v = cardView(
      itemFor(
        relayBooking({ status: "declined", start_date: "2026-10-03", end_date: "2026-10-10" }),
      ),
      ctx,
    );
    expect(v.period).toMatch(/^(3 – 10 Oct|Oct 3 – 10)$/);
    expect(v.dates).toBeNull();
  });
});

describe("screen helpers", () => {
  const blocked = cardView(
    itemFor(relayBooking({ status: "accepted" }, { status: "awaiting_funding" }), [], {
      acct: "absent",
    }),
    { ...ctx, acct: "absent", account: null },
  );

  it("turns an Add M-Pesa or bank button into a quiet link, and leaves other cards alone", () => {
    expect(blocked.primary).toBe("add_account");
    const quiet = withQuietAccount(blocked);
    expect([quiet.primary, quiet.secondary, quiet.secondaryQuiet]).toEqual([
      null,
      "add_account",
      true,
    ]);
    const invite = cardView(itemFor(relayBooking({ status: "pending" })), ctx);
    expect(withQuietAccount(invite)).toBe(invite);
  });

  it("reads the whole card to a screen reader: status, money, dates and the first detail", () => {
    const v = cardView(
      itemFor(
        relayBooking({
          status: "pending",
          created_at: hoursAgo(5),
          start_date: "2026-11-03",
          end_date: "2026-11-30",
        }),
      ),
      ctx,
    );
    expect(cardLabel(v)).toMatch(
      /^Safari Sips, New invite · Sent 5 hours ago, Offer \$1,000, 1 Video, (3 – 30 Nov|Nov 3 – 30), Safari Sips is waiting for your reply\. Open details$/,
    );
  });
});

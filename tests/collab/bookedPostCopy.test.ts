// What the creator is told when they delete their own booked post (AD-SPEC 2.4, O3; licence v2,
// LICENCE-V2.md C3): never refused, the dialog says what the delete does to the booking, and the
// toast what SokoSauti answered. The brand's ad never credits the creator, and a sent-back post is
// the creator's to keep: the changes go up as a new post.
import { describe, expect, it } from "vitest";

import type { OwnerBooking } from "../../src/lib/booked-posts.server";
import {
  PLAIN_DELETE,
  canDeliverAgain,
  deleteDialogCopy,
  deleteErrorText,
  deletedToast,
} from "../../src/lib/bookedPostCopy";

const NOW = new Date("2026-11-10T09:00:00Z");
// The server's shape (ownerBookings): the brand's handle only when it has a profile here, and
// SokoSauti's ends_at, the end date at 23:59:59 UTC.
const booking = (over: Partial<OwnerBooking> = {}): OwnerBooking => ({
  campaignCode: "SS-66666666",
  bookingId: "66666666-7777-4888-8999-000000000000",
  brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
  contentType: "reel",
  bookingState: "open",
  deliveryStatus: "delivered",
  reviewStatus: "pending_review",
  deliveredAt: "2026-11-03T09:00:00Z",
  reviewedAt: null,
  paidAt: null,
  endsAt: "2026-11-30T23:59:59Z",
  ...over,
});
const body = (over: Partial<OwnerBooking> = {}, now: Date = NOW, fresh = true) =>
  deleteDialogCopy(booking(over), "amina", now, fresh).body;

describe("the delete dialog", () => {
  it("a post with no booking, or a refunded or cancelled one: today's plain confirm", () => {
    expect(deleteDialogCopy(null, "amina", NOW)).toEqual(PLAIN_DELETE);
    expect(deleteDialogCopy(booking({ bookingState: "refunded" }), "amina", NOW)).toEqual(
      PLAIN_DELETE,
    );
    expect(deleteDialogCopy(booking({ bookingState: "cancelled" }), "amina", NOW)).toEqual(
      PLAIN_DELETE,
    );
    expect(PLAIN_DELETE).toMatchObject({
      title: "Delete this post?",
      body: "This cannot be undone.",
    });
  });

  it("not reviewed yet: withdrawn from the booking, and the slot reopens until the end date", () => {
    expect(deleteDialogCopy(booking(), "amina", NOW)).toEqual({
      title: "Delete this post?",
      body: "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label, and it's withdrawn from the booking. You can deliver a new one by 30 Nov.",
      confirm: "Delete",
      cancel: "Keep",
    });
    expect(body({ endsAt: null })).toMatch(/You can deliver a new one for this booking\.$/);
  });

  it("the end date is the booking's own day (30 Nov, as the Collabs card shows it), not Nairobi's 1 Dec", () => {
    expect(body()).toContain("by 30 Nov.");
    expect(body({ endsAt: "2027-01-31T23:59:59Z" })).toContain("by 31 Jan 2027.");
  });

  it("past its end date: no new delivery, and the brand gets its money back if nothing else counts", () => {
    expect(body({ endsAt: "2026-10-30T23:59:59Z" }, new Date("2026-10-31T03:00:00Z"))).toBe(
      "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label, and it's withdrawn from the booking. The booking has ended, so you can't deliver a new one. If nothing else you sent counts for it, @kilimofresh gets its money back.",
    );
  });

  it("approved, no licence agreed to: the post and its label go, and it still counts for the booking", () => {
    expect(body({ reviewStatus: "approved" })).toBe(
      "Your post and its “Kilimo Fresh Ltd × @amina” label come down. @kilimofresh already approved it, so it still counts for the booking.",
    );
    expect(body({ reviewStatus: "approved", adLicence: null })).toBe(
      body({ reviewStatus: "approved" }),
    );
  });

  it("approved under the ad licence: the brand can still run it as its own ad, never with the creator's username", () => {
    // The owner's screenshot's booking: @support × @iam_ian (decision (b): the v1 test booking reads
    // the same).
    const support = deleteDialogCopy(
      booking({
        brand: { username: "support", name: "SokoSauti Support", handle: "support" },
        reviewStatus: "approved",
        adLicence: { months: 12, paid: false },
      }),
      "iam_ian",
      NOW,
    ).body;
    expect(support).toBe(
      "Your post and its “@support × @iam_ian” label come down. @support already approved it, so its photo or video is kept for them, and they can still run it as their own ad on SokoSauti Creators for 12 months from your payout or their approval, whichever is later, without adding your username.",
    );
    // Paid or not, the same 12 months: the later of the payout and the approval.
    expect(body({ reviewStatus: "launched", adLicence: { months: 12, paid: true } })).toBe(
      body({ reviewStatus: "approved", adLicence: { months: 12, paid: false } }),
    );
    expect(body({ reviewStatus: "approved", adLicence: { months: 1, paid: true } })).toContain(
      "for 1 month from your payout",
    );
    // Nothing credits the creator on the brand's ad, or says the brand keeps a copy it may not have.
    for (const b of [support, body({ reviewStatus: "approved" })]) {
      expect(b).not.toMatch(/credited|keep their copy|after you're paid|from your payment/);
    }
  });

  it("changes asked: they don't have to delete it, the changes are a new post, and deleting withdraws it", () => {
    expect(body({ reviewStatus: "revision_requested" })).toBe(
      "@kilimofresh asked for changes. You don't have to delete this reel: you can post your changes as a new post. Deleting it withdraws it from the booking. You can deliver a new one by 30 Nov. If you don't, @kilimofresh gets back the whole payment for this booking.",
    );
    expect(body({ reviewStatus: "revision_requested", endsAt: null })).toBe(
      "@kilimofresh asked for changes. You don't have to delete this reel: you can post your changes as a new post. Deleting it withdraws it from the booking. You can deliver a new one for this booking. If you don't before it ends, @kilimofresh gets back the whole payment for this booking.",
    );
    expect(
      body({ reviewStatus: "revision_requested", contentType: "photo", endsAt: null }),
    ).toContain("You don't have to delete this photo:");
  });

  it("changes asked on a booking that ended or closed: deleting withdraws it, with what that means", () => {
    expect(body({ reviewStatus: "revision_requested", bookingState: "paid" })).toBe(
      "@kilimofresh asked for changes. Deleting it withdraws it from the booking. The booking is closed, so you can't deliver a new one.",
    );
    expect(
      body(
        { reviewStatus: "revision_requested", endsAt: "2026-10-30T23:59:59Z" },
        new Date("2026-10-31T03:00:00Z"),
      ),
    ).toBe(
      "@kilimofresh asked for changes. Deleting it withdraws it from the booking. The booking has ended, so you can't deliver a new one. If nothing else you sent counts for it, @kilimofresh gets its money back.",
    );
  });

  it("never sent: it doesn't count for the booking", () => {
    expect(body({ deliveryStatus: "unsent", reviewStatus: "none" })).toBe(
      "It was never sent to @kilimofresh, so it doesn't count for the booking.",
    );
  });

  it("paid, and SokoSauti says it was never approved (released at the deadline): the brand has no copy", () => {
    expect(body({ bookingState: "paid", reviewStatus: "pending_review" })).toBe(
      "It disappears from SokoSauti Creators with its label. @kilimofresh never approved it, so they have no copy.",
    );
  });

  it("not checked with SokoSauti just now: words true whether or not the brand approved it", () => {
    const neutral =
      "Your post and its “Kilimo Fresh Ltd × @amina” label come down. We couldn't check with @kilimofresh just now: if they approved it, it still counts for the booking; if not, it's withdrawn from the booking.";
    // Under the ad licence the creator agreed to.
    expect(body({ adLicence: { months: 12, paid: false } }, NOW, false)).toBe(
      "Your post and its “Kilimo Fresh Ltd × @amina” label come down. We couldn't check with @kilimofresh just now: if they approved it, they can still run the version they approved as their own ad on SokoSauti Creators; if not, it's withdrawn from the booking.",
    );
    // The stale row a reviewed post leaves (approved on SokoSauti, then the release made it paid).
    expect(body({ bookingState: "paid", reviewStatus: "pending_review" }, NOW, false)).toBe(
      neutral,
    );
    expect(body({}, NOW, false)).toBe(neutral);
    expect(body({ reviewStatus: "revision_requested" }, NOW, false)).toBe(neutral);
    // What SokoSauti already settled stays as it is.
    expect(body({ reviewStatus: "approved" }, NOW, false)).toContain("already approved it");
    expect(body({ reviewStatus: "withdrawn" }, NOW, false)).toContain("no longer counts");
  });

  it("quotes the label as fans see it: the brand's handle when it has a profile here", () => {
    expect(
      body({
        brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: "kilimofresh" },
        reviewStatus: "approved",
      }),
    ).toBe(
      "Your post and its “@kilimofresh × @amina” label come down. @kilimofresh already approved it, so it still counts for the booking.",
    );
  });

  it("a brand with no username is named by its business name, never 'Brand'", () => {
    expect(
      deleteDialogCopy(
        booking({
          brand: { username: null, name: "Kilimo Fresh Ltd", handle: null },
          reviewStatus: "approved",
        }),
        "amina",
        NOW,
      ).body,
    ).toContain("Kilimo Fresh Ltd already approved it");
  });
});

describe("a new delivery after a withdrawal", () => {
  it("only while the booking is open and before its end", () => {
    expect(canDeliverAgain("open", "2026-11-30T23:59:59Z", NOW)).toBe(true);
    expect(canDeliverAgain("open", null, NOW)).toBe(true);
    expect(canDeliverAgain("open", "2026-11-09T23:59:59Z", NOW)).toBe(false);
    expect(canDeliverAgain("paid", "2026-11-30T23:59:59Z", NOW)).toBe(false);
    expect(canDeliverAgain(null, null, NOW)).toBe(false);
  });
});

describe("the toast after the delete", () => {
  const brand = { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null };
  it("says the slot reopened, that the brand keeps its copy, or that SokoSauti hears later", () => {
    expect(deletedToast({ booked: false })).toBe("Post deleted");
    expect(
      deletedToast(
        {
          booked: true,
          outcome: "withdrawn",
          brand,
          bookingState: "open",
          endsAt: "2026-11-30T23:59:59Z",
          sentBack: false,
        },
        NOW,
      ),
    ).toBe("Post deleted. It's withdrawn from the booking, so you can deliver a new one.");
    expect(deletedToast({ booked: true, outcome: "kept", brand })).toBe(
      "Post deleted. @kilimofresh approved it, so it still counts for the booking.",
    );
    expect(deletedToast({ booked: true, outcome: "kept", brand }, NOW, { adLicence: true })).toBe(
      "Post deleted. @kilimofresh can still run the version they approved as their own ad on SokoSauti Creators.",
    );
    expect(deletedToast({ booked: true, outcome: "pending", brand })).toBe(
      "Post deleted. We'll let @kilimofresh know in a few minutes.",
    );
    expect(deletedToast({ booked: true, outcome: "none", brand })).toBe("Post deleted");
  });

  it("promises no new delivery once the booking is settled, ended or unknown", () => {
    for (const [bookingState, endsAt] of [
      ["paid", "2026-11-30T23:59:59Z"],
      ["open", "2026-11-09T23:59:59Z"],
      [null, null],
    ] as const) {
      expect(
        deletedToast(
          { booked: true, outcome: "withdrawn", brand, bookingState, endsAt, sentBack: false },
          NOW,
        ),
      ).toBe("Post deleted. It's withdrawn from the booking.");
    }
  });

  it("a sent-back post: withdrawn, never 'so you can deliver a new one' (the slot was already open)", () => {
    expect(
      deletedToast(
        {
          booked: true,
          outcome: "withdrawn",
          brand,
          bookingState: "open",
          endsAt: "2026-11-30T23:59:59Z",
          sentBack: true,
        },
        NOW,
      ),
    ).toBe("Post deleted. It's withdrawn from the booking.");
  });

  it("never shows the delete guard's code", () => {
    expect(deleteErrorText(new Error("booked_post_locked"))).toBe(
      "Couldn't delete this post. Try again.",
    );
    expect(deleteErrorText(new Error("Not authorized"))).toBe("Not authorized");
    expect(deleteErrorText(null)).toBe("Couldn't delete this post. Try again.");
  });
});

// What the creator is told when they delete their own booked post (AD-SPEC 2.4, O3): never refused,
// the dialog says what the delete does to the booking, and the toast what SokoSauti answered.
import { describe, expect, it } from "vitest";

import type { OwnerBooking } from "../../src/lib/booked-posts.server";
import {
  PLAIN_DELETE,
  canDeliverAgain,
  checkingLine,
  deleteDialogCopy,
  deleteErrorText,
  deleteSheetCopy,
  deletedToast,
  postKind,
  postNoun,
  type DeleteSheetInfo,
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

  it("approved: the post goes, the brand keeps its copy", () => {
    expect(body({ reviewStatus: "approved" })).toBe(
      "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label. @kilimofresh already approved it, so they keep their copy.",
    );
  });

  it("approved under the ad licence the creator agreed to: the brand may run it as an ad (spec 2.4)", () => {
    expect(body({ reviewStatus: "approved", adLicence: { months: 12, paid: false } })).toBe(
      "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label. @kilimofresh already approved it, so they keep their copy and can run it as an ad on SokoSauti Creators for 12 months after you're paid, credited to you.",
    );
    expect(body({ reviewStatus: "launched", adLicence: { months: 12, paid: true } })).toContain(
      "can run it as an ad on SokoSauti Creators for 12 months from your payment, credited to you.",
    );
    expect(body({ reviewStatus: "approved", adLicence: null })).toMatch(/keep their copy\.$/);
  });

  it("changes asked: withdrawn, and a new one can be delivered while the booking is open", () => {
    expect(body({ reviewStatus: "revision_requested" })).toBe(
      "@kilimofresh asked for changes, so this reel will be withdrawn from the booking. You can deliver a new one by 30 Nov.",
    );
    expect(body({ reviewStatus: "revision_requested", bookingState: "paid" })).toBe(
      "@kilimofresh asked for changes, so this reel will be withdrawn from the booking. The booking is closed, so you can't deliver a new one.",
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
      "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label. We couldn't check with @kilimofresh just now: if they approved it, they keep their copy; if not, it's withdrawn from the booking.";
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
      "It disappears from SokoSauti Creators with its “@kilimofresh × @amina” label. @kilimofresh already approved it, so they keep their copy.",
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
        },
        NOW,
      ),
    ).toBe("Post deleted. It's withdrawn from the booking, so you can deliver a new one.");
    expect(deletedToast({ booked: true, outcome: "kept", brand })).toBe(
      "Post deleted. @kilimofresh keeps the copy they approved.",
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
        deletedToast({ booked: true, outcome: "withdrawn", brand, bookingState, endsAt }, NOW),
      ).toBe("Post deleted. It's withdrawn from the booking.");
    }
  });

  it("never shows the delete guard's code", () => {
    expect(deleteErrorText(new Error("booked_post_locked"))).toBe(
      "Couldn't delete this post. Try again.",
    );
    expect(deleteErrorText(new Error("Not authorized"))).toBe("Not authorized");
    expect(deleteErrorText(null)).toBe("Couldn't delete this post. Try again.");
  });
});

describe("the Delete sheet (create-v3 3.4): every post, by kind, with phase 1b's booked words", () => {
  const BOOKED = {
    kind: "booked" as const,
    brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
    since: "2026-11-03T09:00:00Z",
  };
  const info = (over: Partial<DeleteSheetInfo> = {}): DeleteSheetInfo => ({
    type: "Photo",
    slideCount: 0,
    paid: null,
    booking: null,
    ...over,
  });
  const sheet = (over: Partial<DeleteSheetInfo> = {}, fresh = true) =>
    deleteSheetCopy(info(over), "amina", NOW, fresh);

  it("names the post by kind: photo, post (a carousel or Write), reel, video", () => {
    expect(postNoun({ type: "Photo", slideCount: 0 })).toBe("photo");
    expect(postNoun({ type: "Photo", slideCount: 1 })).toBe("photo");
    expect(postNoun({ type: "Photo", slideCount: 4 })).toBe("post");
    expect(postNoun({ type: "Write" })).toBe("post");
    expect(postNoun({ type: "Reel" })).toBe("reel");
    expect(postKind({ type: "Video" })).toBe("Video");
    expect(sheet({ type: "Reel" }).title).toBe("Delete this reel?");
    expect(sheet({ slideCount: 3 }).title).toBe("Delete this post?");
  });

  it("plain: where it showed, by kind, and that it can't be undone", () => {
    expect(sheet()).toEqual({
      case: "plain",
      title: "Delete this photo?",
      body: "It'll be removed from your profile, Home and search, with its likes and comments.",
      final: "You can't undo this.",
    });
    expect(sheet({ type: "Video" }).body).toBe(
      "It'll be removed from your profile, the Videos tab and search, with its likes and comments.",
    );
    expect(sheet({ slideCount: 4 }).body).toBe(
      "All 4 photos will be removed from your profile, Home and search, with their likes and comments.",
    );
  });

  it("a refunded or cancelled booking is the plain case (AD-SPEC 2.4 as amended)", () => {
    for (const bookingState of ["refunded", "cancelled"] as const) {
      expect(sheet({ type: "Reel", booking: booking({ bookingState }) }).case).toBe("plain");
      // Refunded since the grid loaded its "Paid partnership" label: the check knows, so the
      // plain words, as phase 1b's dialog said.
      for (const fresh of [true, false]) {
        expect(
          sheet({ type: "Reel", paid: BOOKED, booking: booking({ bookingState }) }, fresh),
        ).toEqual({
          case: "plain",
          title: "Delete this reel?",
          body: "It'll be removed from your profile, Home and search, with its likes and comments.",
          final: "You can't undo this.",
        });
      }
    }
  });

  it("a Brand deal: the plain body, then its label goes with it", () => {
    expect(sheet({ paid: { kind: "deal", brand: "Mitumba Hub" }, slideCount: 3 })).toEqual({
      case: "deal",
      title: "Delete this post?",
      body: "All 3 photos will be removed from your profile, Home and search, with their likes and comments. Its “Brand deal · Mitumba Hub” label goes with it.",
      final: "You can't undo this.",
    });
  });

  it("a booked post: phase 1b's body word for word, in each case", () => {
    const cases: Array<[Partial<OwnerBooking>, string]> = [
      [{}, "pending"],
      [{ reviewStatus: "revision_requested" }, "changes"],
      [{ reviewStatus: "approved" }, "approved"],
      [{ reviewStatus: "launched" }, "approved"],
      [{ bookingState: "paid" }, "paidNeverApproved"],
      [{ reviewStatus: "replaced" }, "closed"],
      [{ reviewStatus: "withdrawn" }, "closed"],
      [{ deliveryStatus: "unsent", reviewStatus: "none" }, "notSent"],
    ];
    for (const [over, which] of cases) {
      const out = sheet({ type: "Reel", paid: BOOKED, booking: booking(over) });
      expect(out.case).toBe(which);
      expect(out.body).toBe(body(over));
      expect(out.title).toBe("Delete this reel?");
      // Nothing about the booking changes for one never sent, so no "can't undo" line.
      expect(out.final).toBe(which === "notSent" ? null : "You can't undo this.");
    }
  });

  it("not checked with SokoSauti, or the booking isn't known: the words true either way", () => {
    const neutral =
      "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label. We couldn't check with @kilimofresh just now: if they approved it, they keep their copy; if not, it's withdrawn from the booking.";
    expect(sheet({ paid: BOOKED, booking: booking() }, false)).toMatchObject({
      case: "unknown",
      body: neutral,
    });
    expect(sheet({ paid: BOOKED, booking: undefined })).toMatchObject({
      case: "unknown",
      body: neutral,
    });
    expect(sheet({ paid: BOOKED, booking: null })).toMatchObject({
      case: "unknown",
      body: neutral,
    });
    // What SokoSauti already settled stays as it is.
    expect(
      sheet({ paid: BOOKED, booking: booking({ reviewStatus: "approved" }) }, false).case,
    ).toBe("approved");
  });

  it("checking a booked post as the sheet opens names the brand", () => {
    expect(checkingLine(BOOKED.brand)).toBe("Checking this post with @kilimofresh…");
    expect(checkingLine({ username: null, name: null, handle: null })).toBe(
      "Checking this post with the brand…",
    );
  });
});

describe("the snackbar after the delete, by kind (create-v3 3.4)", () => {
  const brand = { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null };
  it("names the kind, and says when the brand approved it just before", () => {
    expect(deletedToast({ booked: false }, NOW, "Reel")).toBe("Reel deleted");
    expect(
      deletedToast(
        { booked: true, outcome: "withdrawn", brand, bookingState: "open", endsAt: null },
        NOW,
        "Video",
      ),
    ).toBe("Video deleted. It's withdrawn from the booking, so you can deliver a new one.");
    expect(deletedToast({ booked: true, outcome: "kept", brand }, NOW, "Photo", "approved")).toBe(
      "Photo deleted. @kilimofresh keeps the copy they approved.",
    );
    for (const shown of ["pending", "changes"] as const) {
      expect(deletedToast({ booked: true, outcome: "kept", brand }, NOW, "Reel", shown)).toBe(
        "Reel deleted. @kilimofresh approved it just before, so they keep their copy.",
      );
    }
    expect(deletedToast({ booked: true, outcome: "kept", brand }, NOW, "Reel", "unknown")).toBe(
      "Reel deleted. @kilimofresh keeps the copy they approved.",
    );
    expect(deletedToast({ booked: true, outcome: "pending", brand }, NOW, "Post")).toBe(
      "Post deleted. We'll let @kilimofresh know in a few minutes.",
    );
  });
});

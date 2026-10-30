// What the creator is told when they delete their own booked post (AD-SPEC 2.4, O3): never refused,
// the dialog says what the delete does to the booking, and the toast what SokoSauti answered.
import { describe, expect, it } from "vitest";

import type { OwnerBooking } from "../../src/lib/booked-posts.server";
import { PLAIN_DELETE, deleteDialogCopy, deletedToast } from "../../src/lib/bookedPostCopy";

const NOW = new Date("2026-11-10T09:00:00Z");
const booking = (over: Partial<OwnerBooking> = {}): OwnerBooking => ({
  campaignCode: "SS-66666666",
  bookingId: "66666666-7777-4888-8999-000000000000",
  brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: "kilimofresh" },
  contentType: "reel",
  bookingState: "open",
  deliveryStatus: "delivered",
  reviewStatus: "pending_review",
  deliveredAt: "2026-11-03T09:00:00Z",
  reviewedAt: null,
  paidAt: null,
  endsAt: "2026-11-30T20:59:59Z",
  ...over,
});
const body = (over: Partial<OwnerBooking> = {}) =>
  deleteDialogCopy(booking(over), "amina", NOW).body;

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
      body: "It disappears from SokoSauti Creators with its “@kilimofresh × @amina” label, and it's withdrawn from the booking. You can deliver a new one before 30 Nov.",
      confirm: "Delete",
      cancel: "Keep",
    });
    expect(body({ endsAt: null })).toMatch(/You can deliver a new one for this booking\.$/);
  });

  it("approved: the post goes, the brand keeps its copy", () => {
    expect(body({ reviewStatus: "approved" })).toBe(
      "It disappears from SokoSauti Creators with its “@kilimofresh × @amina” label. @kilimofresh already approved it, so they keep their copy.",
    );
  });

  it("changes asked: withdrawn, and a new one can be delivered", () => {
    expect(body({ reviewStatus: "revision_requested" })).toBe(
      "@kilimofresh asked for changes, so this reel will be withdrawn from the booking and you can deliver a new one.",
    );
  });

  it("never sent: it doesn't count for the booking", () => {
    expect(body({ deliveryStatus: "unsent", reviewStatus: "none" })).toBe(
      "It was never sent to @kilimofresh, so it doesn't count for the booking.",
    );
  });

  it("paid but never approved: the brand has no copy", () => {
    expect(body({ bookingState: "paid", reviewStatus: "pending_review" })).toBe(
      "It disappears from SokoSauti Creators with its label. @kilimofresh never approved it, so they have no copy.",
    );
  });

  it("quotes the label as fans see it: a brand with no profile here shows its business name", () => {
    expect(
      body({
        brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
        reviewStatus: "approved",
      }),
    ).toBe(
      "It disappears from SokoSauti Creators with its “Kilimo Fresh Ltd × @amina” label. @kilimofresh already approved it, so they keep their copy.",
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

describe("the toast after the delete", () => {
  const brand = { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null };
  it("says the slot reopened, that the brand keeps its copy, or that SokoSauti hears later", () => {
    expect(deletedToast({ booked: false })).toBe("Post deleted");
    expect(deletedToast({ booked: true, outcome: "withdrawn", brand })).toBe(
      "Post deleted. It's withdrawn from the booking, so you can deliver a new one.",
    );
    expect(deletedToast({ booked: true, outcome: "kept", brand })).toBe(
      "Post deleted. @kilimofresh keeps the copy they approved.",
    );
    expect(deletedToast({ booked: true, outcome: "pending", brand })).toBe(
      "Post deleted. We'll let @kilimofresh know in a few minutes.",
    );
    expect(deletedToast({ booked: true, outcome: "none", brand })).toBe("Post deleted");
  });
});

// What the creator is told about their own booked post (AD-SPEC 2.4): the delete dialog for each
// state, and what happened after the delete. Never refused (O3): the dialog only says what the
// delete does. Pure, so the copy is pinned by tests/collab/bookedPostCopy.test.ts.
import type { DeleteOutcome, OwnerBooking } from "@/lib/booked-posts.server";
import { brandMention, partnershipLine, shortDate, type PaidBrand } from "@/lib/paidLabel";

/**
 * The brand in the creator's own copy (as the create flow names it, collabLabels brandOf):
 * "@kilimofresh", else its business name, else "the brand".
 */
export function brandWord(brand: PaidBrand): string {
  if (brand.username) return `@${brand.username}`;
  return brandMention(brand)?.text ?? "the brand";
}

const NOUN: Record<OwnerBooking["contentType"], string> = {
  reel: "reel",
  video: "video",
  photo: "photo",
  post: "post",
};

export type DeleteDialogCopy = { title: string; body: string; confirm: string; cancel: string };

/** The plain confirm a post without a live booking keeps (and a refunded booking's post). */
export const PLAIN_DELETE: DeleteDialogCopy = {
  title: "Delete this post?",
  body: "This cannot be undone.",
  confirm: "Delete",
  cancel: "Keep",
};

/** The delete dialog for the creator's own post, by the state of its booking. */
export function deleteDialogCopy(
  booking: OwnerBooking | null,
  you: string | null | undefined,
  now: Date = new Date(),
): DeleteDialogCopy {
  if (!booking || booking.bookingState === "refunded" || booking.bookingState === "cancelled") {
    return PLAIN_DELETE;
  }
  const brand = brandWord(booking.brand);
  // The label quoted as fans see it (a brand with no profile here shows its business name there).
  const pair = you ? `“${partnershipLine(booking.brand, you)}”` : "“Paid partnership”";
  const kind = NOUN[booking.contentType];
  const base = { title: "Delete this post?", confirm: "Delete", cancel: "Keep" };
  const delivered = booking.deliveryStatus === "delivered" || booking.reviewStatus !== "none";
  if (!delivered) {
    return { ...base, body: `It was never sent to ${brand}, so it doesn't count for the booking.` };
  }
  switch (booking.reviewStatus) {
    case "approved":
    case "launched":
      return {
        ...base,
        body: `It disappears from SokoSauti Creators with its ${pair} label. ${brand} already approved it, so they keep their copy.`,
      };
    case "revision_requested":
      return {
        ...base,
        body: `${brand} asked for changes, so this ${kind} will be withdrawn from the booking and you can deliver a new one.`,
      };
    case "replaced":
    case "withdrawn":
      return {
        ...base,
        body: `It disappears from SokoSauti Creators with its label. It no longer counts for the booking.`,
      };
    default:
      if (booking.bookingState === "paid") {
        return {
          ...base,
          body: `It disappears from SokoSauti Creators with its label. ${brand} never approved it, so they have no copy.`,
        };
      }
      return {
        ...base,
        body: `It disappears from SokoSauti Creators with its ${pair} label, and it's withdrawn from the booking. ${
          booking.endsAt
            ? `You can deliver a new one before ${shortDate(booking.endsAt, now)}.`
            : "You can deliver a new one for this booking."
        }`,
      };
  }
}

/** The toast after the delete, by what SokoSauti answered. */
export function deletedToast(outcome: DeleteOutcome): string {
  if (!outcome.booked) return "Post deleted";
  const brand = brandWord(outcome.brand);
  switch (outcome.outcome) {
    case "withdrawn":
      return "Post deleted. It's withdrawn from the booking, so you can deliver a new one.";
    case "kept":
      return `Post deleted. ${brand} keeps the copy they approved.`;
    case "pending":
      return `Post deleted. We'll let ${brand} know in a few minutes.`;
    case "none":
      return "Post deleted";
  }
}

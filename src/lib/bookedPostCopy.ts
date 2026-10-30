// What the creator is told about their own booked post (AD-SPEC 2.4): the delete dialog for each
// state, and what happened after the delete. Never refused (O3): the dialog only says what the
// delete does. Pure, so the copy is pinned by tests/collab/bookedPostCopy.test.ts.
import type { BookingState, DeleteOutcome, OwnerBooking } from "@/lib/booked-posts.server";
import { brandMention, partnershipLine, type PaidBrand } from "@/lib/paidLabel";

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

/**
 * A withdrawn delivery's slot can be filled again: the booking is open and not past its end
 * (deliverable.check refuses escrow_released and campaign_ended). An unknown booking: no.
 */
export function canDeliverAgain(
  bookingState: BookingState | null,
  endsAt: string | null,
  now: Date = new Date(),
): boolean {
  if (bookingState !== "open") return false;
  if (!endsAt) return true;
  const end = Date.parse(endsAt);
  return Number.isNaN(end) || end > now.getTime();
}

/**
 * The booking's last day. SokoSauti's ends_at is its end_date at 23:59:59 UTC, so the day is read in
 * UTC: "30 Nov", as the Collabs card's dates show it (in Nairobi it would already be 1 Dec).
 */
function lastDay(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameYear = d.getUTCFullYear() === now.getUTCFullYear();
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** What a withdrawal leaves the creator: another go, or a closed booking. */
function afterWithdraw(booking: OwnerBooking, brand: string, now: Date): string {
  if (canDeliverAgain(booking.bookingState, booking.endsAt, now)) {
    const day = booking.endsAt ? lastDay(booking.endsAt, now) : "";
    return day
      ? `You can deliver a new one by ${day}.`
      : "You can deliver a new one for this booking.";
  }
  if (booking.bookingState === "open") {
    return `The booking has ended, so you can't deliver a new one. If nothing else you sent counts for it, ${brand} gets its money back.`;
  }
  return "The booking is closed, so you can't deliver a new one.";
}

/** "and can run it as an ad …": the licence the creator agreed to for this booking (AD-SPEC 2.4). */
function adRights(booking: OwnerBooking): string {
  const l = booking.adLicence;
  if (!l) return "";
  const months = l.months === 1 ? "1 month" : `${l.months} months`;
  return ` and can run it as an ad on SokoSauti Creators for ${months} ${
    l.paid ? "from your payment" : "after you're paid"
  }, credited to you`;
}

/**
 * The delete dialog for the creator's own post, by the state of its booking. `fresh` is false when
 * the booking couldn't be checked with SokoSauti just now (refreshOwnerBooking): a post that may
 * have been reviewed since then gets words true either way.
 */
export function deleteDialogCopy(
  booking: OwnerBooking | null,
  you: string | null | undefined,
  now: Date = new Date(),
  fresh: boolean = true,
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
  if (!fresh && ["none", "pending_review", "revision_requested"].includes(booking.reviewStatus)) {
    return {
      ...base,
      body: `It disappears from SokoSauti Creators with its ${pair} label. We couldn't check with ${brand} just now: if they approved it, they keep their copy; if not, it's withdrawn from the booking.`,
    };
  }
  if (!delivered) {
    return { ...base, body: `It was never sent to ${brand}, so it doesn't count for the booking.` };
  }
  switch (booking.reviewStatus) {
    case "approved":
    case "launched":
      return {
        ...base,
        body: `It disappears from SokoSauti Creators with its ${pair} label. ${brand} already approved it, so they keep their copy${adRights(booking)}.`,
      };
    case "revision_requested":
      return {
        ...base,
        body: `${brand} asked for changes, so this ${kind} will be withdrawn from the booking. ${afterWithdraw(booking, brand, now)}`,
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
        body: `It disappears from SokoSauti Creators with its ${pair} label, and it's withdrawn from the booking. ${afterWithdraw(booking, brand, now)}`,
      };
  }
}

/** The toast after the delete, by what SokoSauti answered. */
export function deletedToast(outcome: DeleteOutcome, now: Date = new Date()): string {
  if (!outcome.booked) return "Post deleted";
  const brand = brandWord(outcome.brand);
  switch (outcome.outcome) {
    case "withdrawn":
      return canDeliverAgain(outcome.bookingState, outcome.endsAt, now)
        ? "Post deleted. It's withdrawn from the booking, so you can deliver a new one."
        : "Post deleted. It's withdrawn from the booking.";
    case "kept":
      return `Post deleted. ${brand} keeps the copy they approved.`;
    case "pending":
      return `Post deleted. We'll let ${brand} know in a few minutes.`;
    case "none":
      return "Post deleted";
  }
}

/** A failed delete, in words: the delete guard's code never reaches the creator. */
export function deleteErrorText(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (!m || /booked_post_locked|42501/.test(m)) return "Couldn't delete this post. Try again.";
  return m;
}

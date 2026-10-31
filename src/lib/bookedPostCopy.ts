// What the creator is told about their own booked post (AD-SPEC 2.4): the delete dialog for each
// state, and what happened after the delete. Never refused (O3): the dialog only says what the
// delete does. Pure, so the copy is pinned by tests/collab/bookedPostCopy.test.ts.
//
// Licence v2 (LICENCE-V2.md C3; the owner's model, 30 Oct 2026): the post and its label are the
// creator's to keep or delete. A version the brand approved can still be saved and run as the
// brand's own ad (never with the creator's username), and a version it sent back is never saved for
// it, so deleting one only withdraws it: the changes go up as a new post. Decision (b): the wording
// follows whether the creator agreed to a licence, never its version, so the owner's v1 test booking
// reads the same.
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

/**
 * A sent-back post the creator may delete, while the booking is open and not past its end: the slot
 * is already open (the brand asked for changes), and the money follows what they deliver by the end.
 */
function refundIfNotRedelivered(booking: OwnerBooking, brand: string, now: Date): string {
  const day = booking.endsAt ? lastDay(booking.endsAt, now) : "";
  return day
    ? `You can deliver a new one by ${day}. If you don't, ${brand} gets back the whole payment for this booking.`
    : `You can deliver a new one for this booking. If you don't before it ends, ${brand} gets back the whole payment for this booking.`;
}

/**
 * "…, and they can still run it as their own ad …": the licence the creator agreed to for this
 * booking (licence v2: 12 months from the payout or the approval, whichever is later; the ad never
 * adds the creator's username).
 */
function adRights(booking: OwnerBooking): string {
  const l = booking.adLicence;
  if (!l) return "";
  const months = l.months === 1 ? "1 month" : `${l.months} months`;
  return `, and they can still run it as their own ad on SokoSauti Creators for ${months} from your payout or their approval, whichever is later, without adding your username`;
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
    const approved = booking.adLicence
      ? "they can still run the version they approved as their own ad on SokoSauti Creators"
      : "it still counts for the booking";
    return {
      ...base,
      body: `Your post and its ${pair} label come down. We couldn't check with ${brand} just now: if they approved it, ${approved}; if not, it's withdrawn from the booking.`,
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
        body: booking.adLicence
          ? `Your post and its ${pair} label come down. ${brand} already approved it, so its photo or video is kept for them${adRights(booking)}.`
          : `Your post and its ${pair} label come down. ${brand} already approved it, so it still counts for the booking.`,
      };
    case "revision_requested":
      // Deleting isn't what reopens the delivery (the request did): the changes go up as a new post,
      // and the money consequence is said where the creator decides.
      return {
        ...base,
        body: canDeliverAgain(booking.bookingState, booking.endsAt, now)
          ? `${brand} asked for changes. You don't have to delete this ${kind}: you can post your changes as a new post. Deleting it withdraws it from the booking. ${refundIfNotRedelivered(booking, brand, now)}`
          : `${brand} asked for changes. Deleting it withdraws it from the booking. ${afterWithdraw(booking, brand, now)}`,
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

/**
 * The toast after the delete, by what SokoSauti answered. `adLicence`: the booking the dialog showed
 * carries a licence the creator agreed to.
 */
export function deletedToast(
  outcome: DeleteOutcome,
  now: Date = new Date(),
  { adLicence = false }: { adLicence?: boolean } = {},
): string {
  if (!outcome.booked) return "Post deleted";
  const brand = brandWord(outcome.brand);
  switch (outcome.outcome) {
    case "withdrawn":
      // A sent-back post's slot was already open: deleting it didn't reopen anything.
      return !outcome.sentBack && canDeliverAgain(outcome.bookingState, outcome.endsAt, now)
        ? "Post deleted. It's withdrawn from the booking, so you can deliver a new one."
        : "Post deleted. It's withdrawn from the booking.";
    case "kept":
      return adLicence
        ? `Post deleted. ${brand} can still run the version they approved as their own ad on SokoSauti Creators.`
        : `Post deleted. ${brand} approved it, so it still counts for the booking.`;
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

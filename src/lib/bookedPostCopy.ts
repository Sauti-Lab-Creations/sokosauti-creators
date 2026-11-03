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
//
// create-v3 3.4 extends it for the Delete sheet (DeletePostSheet) on every post, not only booked
// ones: deleteSheetCopy names the case, the title by kind ("Delete this video?"), a plain post's
// body by where it shows (src/components/posts/copy.ts), the Brand deal line, and "You can't undo
// this." A booked post's body is deleteDialogCopy's, word for word (licence v2's for an approved,
// sent-back or unchecked post). The snackbar after the delete is deletedToast, by kind, with the case
// the sheet showed and whether its booking carries a licence.
import { t } from "@/components/posts/copy";
import type { BookingState, DeleteOutcome, OwnerBooking } from "@/lib/booked-posts.server";
import { brandMention, partnershipLine, type PaidBrand, type PaidLabel } from "@/lib/paidLabel";
import { deleteErrorCode } from "@/lib/posts.shared";
import { FORMAT_KIND, kindLabel, kindNoun, postKindOf } from "@/lib/vocabulary";

/**
 * The brand in the creator's own copy (as the create flow names it, collabLabels brandOf):
 * "@kilimofresh", else its business name, else "the brand".
 */
export function brandWord(brand: PaidBrand): string {
  if (brand.username) return `@${brand.username}`;
  return brandMention(brand)?.text ?? "the brand";
}

/** A booked format as a noun (src/lib/vocabulary.ts): key `reel` is a "video", key `video` a "reel". */
const NOUN = (key: OwnerBooking["contentType"]): string => kindNoun(FORMAT_KIND[key]);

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
  const pair = quotedPair(booking.brand, you);
  const kind = NOUN(booking.contentType);
  const base = { title: "Delete this post?", confirm: "Delete", cancel: "Keep" };
  const delivered = booking.deliveryStatus === "delivered" || booking.reviewStatus !== "none";
  if (!fresh && ["none", "pending_review", "revision_requested"].includes(booking.reviewStatus)) {
    return { ...base, body: uncheckedBody(booking.brand, you, !!booking.adLicence) };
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

/** The label quoted as fans see it (a brand with no profile here shows its business name there). */
function quotedPair(brand: PaidBrand, you: string | null | undefined): string {
  return you ? `“${partnershipLine(brand, you)}”` : "“Paid partnership”";
}

/**
 * A booked post whose review couldn't be checked just now: words true either way (licence v2, C3).
 * `adLicence`: the booking carries a licence the creator agreed to; false when that isn't known
 * either (a label whose booking couldn't be read), since an approved post counts for the booking
 * with or without one.
 */
function uncheckedBody(
  brand: PaidBrand,
  you: string | null | undefined,
  adLicence: boolean,
): string {
  const approved = adLicence
    ? "they can still run the version they approved as their own ad on SokoSauti Creators"
    : "it still counts for the booking";
  return `Your post and its ${quotedPair(brand, you)} label come down. We couldn't check with ${brandWord(brand)} just now: if they approved it, ${approved}; if not, it's withdrawn from the booking.`;
}

/** While a booked post is checked with SokoSauti as the sheet opens (myPostBooking). */
export function checkingLine(brand: PaidBrand): string {
  return `Checking this post with ${brandWord(brand)}…`;
}

/** Which words the Delete sheet shows (create-v3 3.4). */
export type DeleteCase =
  | "plain"
  | "deal"
  | "notSent"
  | "pending"
  | "changes"
  | "approved"
  | "paidNeverApproved"
  | "closed"
  | "unknown";

/** The post as the Delete sheet knows it. */
export type DeleteSheetInfo = {
  /** posts.type: Photo, Reel, Video or Write. */
  type: string;
  /** A carousel's photo count; 0 or 1 for anything else. */
  slideCount: number;
  paid: PaidLabel;
  /** The booking (null: none, or refunded or cancelled); undefined: not known. */
  booking: OwnerBooking | null | undefined;
};

export type DeleteSheetCopy = {
  case: DeleteCase;
  title: string;
  body: string;
  /** "You can't undo this.", or null where nothing about the booking changes (notSent). */
  final: string | null;
  /**
   * The booking the words are for carries a licence the creator agreed to (licence v2, C3): the
   * snackbar after the delete then says what the brand can still do with the version it approved.
   */
  adLicence: boolean;
};

/**
 * "photo", "post" (a carousel or Write), "video" (stored Reel, on Home) or "reel" (stored Video, in
 * the Reels tab), from src/lib/vocabulary.ts.
 */
export function postNoun(post: { type: string; slideCount?: number }): string {
  return kindNoun(postKindOf(post));
}

/** "Photo", "Post", "Video" (stored Reel) or "Reel" (stored Video). */
export function postKind(post: { type: string; slideCount?: number }): string {
  return kindLabel(postKindOf(post));
}

/** A live booking: one that still shows the label (not refunded or cancelled). */
export function liveBooking(booking: OwnerBooking | null | undefined): booking is OwnerBooking {
  return !!booking && booking.bookingState !== "refunded" && booking.bookingState !== "cancelled";
}

/** The case of a live booking, by the same steps as deleteDialogCopy. */
function bookedCase(booking: OwnerBooking, fresh: boolean): DeleteCase {
  if (!fresh && ["none", "pending_review", "revision_requested"].includes(booking.reviewStatus)) {
    return "unknown";
  }
  const delivered = booking.deliveryStatus === "delivered" || booking.reviewStatus !== "none";
  if (!delivered) return "notSent";
  switch (booking.reviewStatus) {
    case "approved":
    case "launched":
      return "approved";
    case "revision_requested":
      return "changes";
    case "replaced":
    case "withdrawn":
      return "closed";
    default:
      return booking.bookingState === "paid" ? "paidNeverApproved" : "pending";
  }
}

/** Where a plain post showed, by kind: "…your profile, Home and search…" (a Reel: the Reels tab). */
function plainBody(info: Pick<DeleteSheetInfo, "type" | "slideCount">): string {
  if (info.type === "Video") return t("delete.body.videos");
  if (info.slideCount > 1) return t("delete.body.carousel", { n: info.slideCount });
  return t("delete.body.home");
}

/**
 * The Delete sheet's words for the creator's own post (create-v3 3.4). `fresh` is false when a live
 * booking couldn't be checked with SokoSauti; a booked label whose booking isn't known (`booking`
 * undefined, or null while the post shows "Paid partnership") is `unknown` too. A booking refunded
 * or cancelled since the label was loaded is known: the plain words, as phase 1b's dialog says. A
 * booked post's body is the delete dialog's (deleteDialogCopy, licence v2's words: the post and its
 * label come down, what the brand can still do with an approved version, and that a sent-back one
 * needn't be deleted); the others are kind-aware.
 */
export function deleteSheetCopy(
  info: DeleteSheetInfo,
  you: string | null | undefined,
  now: Date = new Date(),
  fresh: boolean = true,
): DeleteSheetCopy {
  const title = t("delete.title", { noun: postNoun(info) });
  const final = t("delete.final");
  const label = info.paid;
  if (liveBooking(info.booking)) {
    const which = bookedCase(info.booking, fresh);
    const body = deleteDialogCopy(info.booking, you, now, fresh).body;
    return {
      case: which,
      title,
      body,
      final: which === "notSent" ? null : final,
      adLicence: !!info.booking.adLicence,
    };
  }
  if (label?.kind === "booked" && !info.booking) {
    // The label is on the post but its booking isn't known: say what can't be known.
    return {
      case: "unknown",
      title,
      body: uncheckedBody(label.brand, you, false),
      final,
      adLicence: false,
    };
  }
  if (label?.kind === "deal") {
    return {
      case: "deal",
      title,
      body: `${plainBody(info)} ${t("delete.deal", { brand: label.brand })}`,
      final,
      adLicence: false,
    };
  }
  return { case: "plain", title, body: plainBody(info), final, adLicence: false };
}

/**
 * The snackbar after the delete, by what SokoSauti answered (create-v3 3.4): "{Kind} deleted…".
 * `shown` is the case the sheet showed: an approval that crossed a promised withdrawal says so.
 * `adLicence`: the booking the sheet showed carries a licence the creator agreed to (licence v2,
 * C3: the brand can still run the version it approved as its own ad).
 */
export function deletedToast(
  outcome: DeleteOutcome,
  now: Date = new Date(),
  kind: string = "Post",
  shown?: DeleteCase,
  { adLicence = false }: { adLicence?: boolean } = {},
): string {
  const deleted = `${kind} deleted`;
  if (!outcome.booked) return deleted;
  const brand = brandWord(outcome.brand);
  switch (outcome.outcome) {
    case "withdrawn":
      // A sent-back post's slot was already open: deleting it didn't reopen anything.
      return !outcome.sentBack && canDeliverAgain(outcome.bookingState, outcome.endsAt, now)
        ? `${deleted}. It's withdrawn from the booking, so you can deliver a new one.`
        : `${deleted}. It's withdrawn from the booking.`;
    case "kept":
      if (shown === "pending" || shown === "changes") {
        return adLicence
          ? `${deleted}. ${brand} approved it just before, so they can still run it as their own ad on SokoSauti Creators.`
          : `${deleted}. ${brand} approved it just before, so it still counts for the booking.`;
      }
      return adLicence
        ? `${deleted}. ${brand} can still run the version they approved as their own ad on SokoSauti Creators.`
        : `${deleted}. ${brand} approved it, so it still counts for the booking.`;
    case "pending":
      return `${deleted}. We'll let ${brand} know in a few minutes.`;
    case "none":
      return deleted;
  }
}

/**
 * A failed delete, in words (phase 1b's tile dialog, the POST_MENU rollback): the delete guard's
 * code never reaches the creator, nor deletePost's own codes (create-v3 3.6), nor any other error's
 * text (user-safe-errors C46): only deletePost's code picks the words.
 */
export function deleteErrorText(e: unknown): string {
  const code = deleteErrorCode(e);
  if (code === "account_suspended") return t("delete.err.suspended");
  if (code === "not_authorized") return "Not authorized";
  return "Couldn't delete this post. Try again.";
}

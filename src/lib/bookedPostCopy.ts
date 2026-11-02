// What the creator is told about their own booked post (AD-SPEC 2.4): the delete dialog for each
// state, and what happened after the delete. Never refused (O3): the dialog only says what the
// delete does. Pure, so the copy is pinned by tests/collab/bookedPostCopy.test.ts.
//
// create-v3 3.4 extends it for the Delete sheet (DeletePostSheet) on every post, not only booked
// ones: deleteSheetCopy names the case, the title by kind ("Delete this reel?"), a plain post's
// body by where it shows (src/components/posts/copy.ts), the Brand deal line, and "You can't undo
// this." A booked post's body is phase 1b's, word for word (deleteDialogCopy). The snackbar after
// the delete is deletedToast, by kind, with the case the sheet showed.
import { t } from "@/components/posts/copy";
import type { BookingState, DeleteOutcome, OwnerBooking } from "@/lib/booked-posts.server";
import { brandMention, partnershipLine, type PaidBrand, type PaidLabel } from "@/lib/paidLabel";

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
  const pair = quotedPair(booking.brand, you);
  const kind = NOUN[booking.contentType];
  const base = { title: "Delete this post?", confirm: "Delete", cancel: "Keep" };
  const delivered = booking.deliveryStatus === "delivered" || booking.reviewStatus !== "none";
  if (!fresh && ["none", "pending_review", "revision_requested"].includes(booking.reviewStatus)) {
    return { ...base, body: uncheckedBody(booking.brand, you) };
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

/** The label quoted as fans see it (a brand with no profile here shows its business name there). */
function quotedPair(brand: PaidBrand, you: string | null | undefined): string {
  return you ? `“${partnershipLine(brand, you)}”` : "“Paid partnership”";
}

/** A booked post whose review couldn't be checked just now: words true either way. */
function uncheckedBody(brand: PaidBrand, you: string | null | undefined): string {
  return `It disappears from SokoSauti Creators with its ${quotedPair(brand, you)} label. We couldn't check with ${brandWord(brand)} just now: if they approved it, they keep their copy; if not, it's withdrawn from the booking.`;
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
};

/** "photo", "post" (a carousel or Write), "reel" or "video". */
export function postNoun(post: { type: string; slideCount?: number }): string {
  if (post.type === "Reel") return "reel";
  if (post.type === "Video") return "video";
  if (post.type === "Write" || (post.slideCount ?? 0) > 1) return "post";
  return "photo";
}

/** "Photo", "Post", "Reel" or "Video". */
export function postKind(post: { type: string; slideCount?: number }): string {
  const noun = postNoun(post);
  return noun.charAt(0).toUpperCase() + noun.slice(1);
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

/** Where a plain post showed, by kind: "…your profile, Home and search…" */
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
 * booked post's body is phase 1b's (deleteDialogCopy); the others are kind-aware.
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
    return { case: which, title, body, final: which === "notSent" ? null : final };
  }
  if (label?.kind === "booked" && !info.booking) {
    // The label is on the post but its booking isn't known: say what can't be known.
    return { case: "unknown", title, body: uncheckedBody(label.brand, you), final };
  }
  if (label?.kind === "deal") {
    return {
      case: "deal",
      title,
      body: `${plainBody(info)} ${t("delete.deal", { brand: label.brand })}`,
      final,
    };
  }
  return { case: "plain", title, body: plainBody(info), final };
}

/**
 * The snackbar after the delete, by what SokoSauti answered (create-v3 3.4): "{Kind} deleted…".
 * `shown` is the case the sheet showed: an approval that crossed a promised withdrawal says so.
 */
export function deletedToast(
  outcome: DeleteOutcome,
  now: Date = new Date(),
  kind: string = "Post",
  shown?: DeleteCase,
): string {
  const deleted = `${kind} deleted`;
  if (!outcome.booked) return deleted;
  const brand = brandWord(outcome.brand);
  switch (outcome.outcome) {
    case "withdrawn":
      return canDeliverAgain(outcome.bookingState, outcome.endsAt, now)
        ? `${deleted}. It's withdrawn from the booking, so you can deliver a new one.`
        : `${deleted}. It's withdrawn from the booking.`;
    case "kept":
      return shown === "pending" || shown === "changes"
        ? `${deleted}. ${brand} approved it just before, so they keep their copy.`
        : `${deleted}. ${brand} keeps the copy they approved.`;
    case "pending":
      return `${deleted}. We'll let ${brand} know in a few minutes.`;
    case "none":
      return deleted;
  }
}

/**
 * A failed delete, in words (phase 1b's tile dialog, the POST_MENU rollback): the delete guard's
 * code never reaches the creator, nor deletePost's own codes (create-v3 3.6).
 */
export function deleteErrorText(e: unknown): string {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  if (!m || /booked_post_locked|42501|^failed$/.test(m))
    return "Couldn't delete this post. Try again.";
  if (m === "account_suspended") return t("delete.err.suspended");
  if (m === "not_authorized") return "Not authorized";
  return m;
}

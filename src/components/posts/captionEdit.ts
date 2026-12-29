// What Edit caption (create-v3 3.7) says and decides, kept pure: where the caption starts from, when
// Save is on, the words for each refusal, and the brand a locked paid partnership names. Pinned by
// tests/posts/captionEdit.test.ts. Kept apart from EditCaptionSheet.tsx so that file exports
// components only.
import type { OwnerBooking } from "@/lib/booked-posts.server";
import { brandWord } from "@/lib/bookedPostCopy";
import type { CaptionEditCode } from "@/lib/posts.shared";
import { t } from "./copy";
import type { PostTarget } from "./postOptions";

/** A save that has no answer after this is shown as failed (the creator can try again). */
export const CAPTION_SAVE_TIMEOUT_MS = 10_000;

/**
 * The caption the sheet starts from: the target's own when it is the stored one (a feed post,
 * MyPost), else the server's (getPostManageInfo), else null while that loads.
 */
export function startingCaption(
  target: Pick<PostTarget, "caption" | "captionExact">,
  serverCaption: string | null | undefined,
): string | null {
  if (typeof serverCaption === "string") return serverCaption;
  return target.captionExact ? target.caption : null;
}

/** Save is on once the text differs from where it started (an empty caption is allowed). */
export function captionChanged(start: string | null, text: string | null): boolean {
  return start !== null && text !== null && text !== start;
}

/** The brand a locked caption names: the booking's, else the paid label's, else "the brand". */
export function lockedBrand(
  target: Pick<PostTarget, "paid">,
  booking: OwnerBooking | null | undefined,
): string {
  if (booking) return brandWord(booking.brand);
  if (target.paid?.kind === "booked") return brandWord(target.paid.brand);
  return "the brand";
}

/**
 * The line under the caption for a refused save, or null when the field says it itself (a link:
 * CaptionField's own "Remove “…” to post.") or the sheet closes (`gone`).
 */
export function captionErrorLine(code: CaptionEditCode | "offline", brand: string): string | null {
  switch (code) {
    case "offline":
      return t("caption.err.offline");
    case "booked_post_locked":
      return t("caption.locked", { brand });
    case "account_suspended":
      return t("caption.err.suspended");
    case "not_authorized":
      return t("caption.err.notYours");
    case "links":
    case "gone":
      return null;
    default:
      return t("caption.err.generic");
  }
}

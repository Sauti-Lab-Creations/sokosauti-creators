// Every string the post surfaces show around a published post (create-v3 spec 8.3): the profile
// grid's tiles, Home's "Full" chip and deep link, the Videos page, Post options and the Delete
// sheet. Keys follow the spec; `{name}` marks a variable, filled by `t(key, vars)`. English first;
// Swahili follows the P1.5 translator pass (tests/create/copy.test.ts checks every `t("...")`
// against this file). A booked post's delete words and the snackbars after a delete are licence
// v2's, in src/lib/bookedPostCopy.ts.
import { fill, type CopyVars } from "@/components/create/copy";

const en = {
  // Post options (3.2)
  "options.a11y": "Post options",
  "options.close.a11y": "Close",
  "options.header": "{kind} · Posted {date}",
  "options.noCaption": "No caption",
  "options.deal": "Brand deal · {brand}",
  "status.sent": "Waiting for {brand} to approve",
  "status.notSent": "Not sent to {brand} yet",
  "status.changes": "{brand} asked for changes",
  "status.approved": "Approved by {brand} · {date}",
  "status.paid": "Paid · {date}",
  "options.share": "Share",
  "options.copy": "Copy link",
  "options.copied": "Link copied",
  "options.copyFailed": "Couldn't copy the link.",
  "options.editCaption": "Edit caption",
  "options.editCaption.locked": "Locked while {brand}'s booking is open",
  "options.offline": "You're offline",
  "options.collabs": "Open in Collabs",
  "options.delete": "Delete",
  "options.delete.withdraw": "Also withdraws it from {brand}'s booking",
  // An approved post (licence v2, C3): with a licence the creator agreed to, and without one.
  "options.delete.keptAd": "{brand} can still run the version they approved as their own ad",
  "options.delete.kept": "{brand} approved it, so it still counts for the booking",

  // The Delete sheet (3.3, 3.4)
  "delete.title": "Delete this {noun}?",
  "delete.body.home":
    "It'll be removed from your profile, Home and search, with its likes and comments.",
  "delete.body.videos":
    "It'll be removed from your profile, the Videos tab and search, with its likes and comments.",
  "delete.body.carousel":
    "All {n} photos will be removed from your profile, Home and search, with their likes and comments.",
  "delete.deal": "Its “Brand deal · {brand}” label goes with it.",
  "delete.final": "You can't undo this.",
  "delete.likes": "{n} likes",
  "delete.likes.one": "1 like",
  "delete.comments": "{n} comments",
  "delete.comments.one": "1 comment",
  "delete.confirm": "Delete",
  "delete.keep": "Keep",
  "delete.close": "Close",
  "delete.deleting": "Deleting…",
  "delete.retry": "Try again",
  "delete.err.offline": "You're offline. Connect to delete this {noun}.",
  "delete.err.generic": "Couldn't delete. Check your connection and try again.",
  "delete.err.suspended": "Your account is restricted, so posts can't be deleted right now.",
  "delete.err.notYours": "This {noun} isn't yours to delete.",
  "delete.gone": "This {noun} was already deleted.",

  // Profile grid (1.5)
  "tile.a11y": "{kind}, {date}{paid}. Open",
  "tile.paid": ", paid partnership",
  "tile.hint": "Touch and hold for options",
  "tile.openFailed": "Couldn't open this post. Check your connection and try again.",
  "grid.empty.title": "Your posts will show here",
  "grid.empty.cta": "Create a post",

  // Home card (1.5)
  "card.full": "Full",
  "card.full.a11y": "Open the full reel",
  "home.postGone": "This post isn't available.",

  // Videos (1.5, 3.1)
  "videos.h1": "Videos",
  "rail.more": "More",
  "rail.more.a11y": "Post options",
} as const;

export type PostsCopyKey = keyof typeof en;

export const postsCopy: {
  en: Record<PostsCopyKey, string>;
  sw?: Partial<Record<PostsCopyKey, string>>;
} = { en };

/** The English string for `key`, with its placeholders filled. */
export function t(key: PostsCopyKey, vars?: CopyVars): string {
  return fill(postsCopy.en[key], vars);
}

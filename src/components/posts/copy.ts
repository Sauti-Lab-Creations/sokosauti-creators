// Every string the post surfaces show around a published post (create-v3 spec 8.3): the profile
// grid's tiles, Home's "Full" chip and deep link, the Videos page, Post options and the Delete
// sheet, and Edit caption (v3b). Keys follow the spec; `{name}` marks a variable, filled by
// `t(key, vars)`. English first; Swahili follows the P1.5 translator pass, with v3b's drafts below
// (tests/create/copy.test.ts checks every `t("...")` against this file, and the drafts' keys and
// placeholders against the English). A booked post's delete words and the snackbars after a delete
// are phase 1b's, in src/lib/bookedPostCopy.ts.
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
  "options.delete.kept": "{brand} keeps the copy they approved",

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

  // Edit caption (3.7, v3b). The link refusal is the composer's own "caption.linkError".
  "caption.title": "Edit caption",
  "caption.back.a11y": "Back",
  "caption.save": "Save",
  "caption.saving": "Saving…",
  "caption.saved": "Caption updated",
  "caption.discard.title": "Discard your changes?",
  "caption.discard.body": "Your post keeps its caption as it was.",
  "caption.discard": "Discard",
  "caption.keep": "Keep editing",
  "caption.locked":
    "Captions of paid partnership posts can't change while {brand}'s booking is open.",
  "caption.err.offline": "You're offline. Connect to save your caption.",
  "caption.err.generic": "Couldn't save your caption. Check your connection and try again.",
  "caption.err.suspended": "Your account is restricted, so captions can't be changed right now.",
  "caption.err.notYours": "This post isn't yours to edit.",
  // After the post's age in the post sheet and on Home, once migration 0025 is live.
  "caption.edited": "Edited",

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

/**
 * Swahili drafts for v3b's Edit caption lines (spec 8.3 marks them [sw]), for the P1.5 translator
 * pass to check before they are shown: the app shows English only until then (`t` reads `en`).
 * Lines about a brand's booking are [sw-review].
 */
const sw: Partial<Record<PostsCopyKey, string>> = {
  "options.editCaption": "Hariri maelezo",
  "options.editCaption.locked": "Imefungwa wakati oda ya {brand} bado iko wazi",
  "caption.title": "Hariri maelezo",
  "caption.back.a11y": "Rudi",
  "caption.save": "Hifadhi",
  "caption.saving": "Inahifadhi…",
  "caption.saved": "Maelezo yamesasishwa",
  "caption.discard.title": "Ondoa mabadiliko yako?",
  "caption.discard.body": "Chapisho lako litabaki na maelezo yake ya awali.",
  "caption.discard": "Ondoa",
  "caption.keep": "Endelea kuhariri",
  "caption.locked":
    "Maelezo ya machapisho ya ushirikiano wa kulipwa hayawezi kubadilishwa wakati oda ya {brand} bado iko wazi.",
  "caption.err.offline": "Huna mtandao. Unganisha ili kuhifadhi maelezo yako.",
  "caption.err.generic":
    "Imeshindikana kuhifadhi maelezo yako. Angalia mtandao wako kisha ujaribu tena.",
  "caption.err.suspended":
    "Akaunti yako imezuiliwa, kwa hivyo maelezo hayawezi kubadilishwa kwa sasa.",
  "caption.err.notYours": "Chapisho hili si lako kuhariri.",
  "caption.edited": "Imehaririwa",
};

export const postsCopy: {
  en: Record<PostsCopyKey, string>;
  sw?: Partial<Record<PostsCopyKey, string>>;
} = { en, sw };

/** The English string for `key`, with its placeholders filled. */
export function t(key: PostsCopyKey, vars?: CopyVars): string {
  return fill(postsCopy.en[key], vars);
}

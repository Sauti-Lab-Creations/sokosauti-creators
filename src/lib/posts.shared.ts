// Post field limits, shared by the server (createPost's CreateSchema, createPostForUser and the
// posts.location CHECK in migration 0020) and the phone (the create flow cuts or caps each field
// before Post), so a post the composer accepts is never refused by the schema. Lengths are counted
// the way zod counts them: in UTF-16 code units (`string.length`).

/** posts.title. The create flow derives it from the caption (src/lib/create/postFields.ts). */
export const MAX_TITLE_LENGTH = 140;

/** posts.caption. */
export const MAX_CAPTION_LENGTH = 2000;

/** posts.location (migration 0020's CHECK allows 1 to 60 characters). */
export const MAX_LOCATION_LENGTH = 60;

/** A comment's longest body: addComment's schema and every comment box (user-safe-errors C40). */
export const MAX_COMMENT_LENGTH = 1000;

/**
 * The codes a failed deletePost answers with (create-v3 3.6), so the phone's Delete sheet picks its
 * words without reading server text: a suspended account (0019's guard, or deleteOwnPost's own
 * check for a booked post), someone else's post, and anything else (a network error, a timeout, a
 * read that failed) as `failed`, which the creator can try again.
 */
export type DeleteErrorCode = "account_suspended" | "not_authorized" | "failed";

const DELETE_ERROR_CODES: readonly string[] = ["account_suspended", "not_authorized", "failed"];

/** What deletePost's error says with its code (a UserFacingError); the sheets use their own copy. */
export const DELETE_ERROR_MESSAGE: Record<DeleteErrorCode, string> = {
  account_suspended: "Your account is restricted, so posts can't be deleted right now.",
  not_authorized: "This post isn't yours to delete.",
  failed: "Couldn't delete this post. Try again.",
};

/**
 * The code of an error from deletePost, on the server (to answer with) and on the phone: the
 * error's own `code` when deletePost set one, else read from the database's or an older build's
 * words.
 */
export function deleteErrorCode(e: unknown): DeleteErrorCode {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : null;
  if (typeof code === "string" && DELETE_ERROR_CODES.includes(code)) return code as DeleteErrorCode;
  const m =
    e instanceof Error
      ? e.message
      : typeof e === "string"
        ? e
        : typeof (e as { message?: unknown } | null)?.message === "string"
          ? (e as { message: string }).message
          : "";
  if (/account_suspended/.test(m)) return "account_suspended";
  if (/not_authorized|^Not authorized$/.test(m)) return "not_authorized";
  return "failed";
}

// ---------------------------------------------------------------- a post's stored shape (0025)

/** posts.media_width and media_height (migration 0025's CHECK): set together, 1 to 16384 each. */
export const MAX_MEDIA_SIDE = 16384;

/** posts.duration_ms (migration 0025's CHECK): 0 to 6 hours. */
export const MAX_DURATION_MS = 21_600_000;

// ---------------------------------------------------------------- Edit caption (create-v3 3.7)

/**
 * The codes a failed updatePostCaption answers with, so the Edit caption sheet picks its words
 * without reading server text: a link in the caption, a suspended account, someone else's post, a
 * post that is gone, a paid partnership's caption locked by its open or paid booking (0021's
 * booked_post_locked), and anything else as `failed`, which the creator can try again.
 */
export type CaptionEditCode =
  | "links"
  | "account_suspended"
  | "not_authorized"
  | "gone"
  | "booked_post_locked"
  | "failed";

const CAPTION_EDIT_CODES: readonly string[] = [
  "links",
  "account_suspended",
  "not_authorized",
  "gone",
  "booked_post_locked",
  "failed",
];

/**
 * The refusal for a link in any text field (createPost and Edit caption). The phone maps "Links
 * aren't allowed" to `moderation`.
 */
export const LINKS_NOT_ALLOWED =
  "Links aren't allowed in captions. Please remove URLs and try again.";

/**
 * What updatePostCaption's error says with its code (a UserFacingError, so the code crosses the
 * error boundary); the Edit caption sheet picks its own copy by the code.
 */
export const CAPTION_ERROR_MESSAGE: Record<CaptionEditCode, string> = {
  links: LINKS_NOT_ALLOWED,
  account_suspended: "Your account is restricted, so captions can't be changed right now.",
  not_authorized: "This post isn't yours to edit.",
  gone: "This post isn't available.",
  booked_post_locked:
    "Captions of paid partnership posts can't change while the brand's booking is open.",
  failed: "Couldn't save your caption. Try again.",
};

/**
 * The code of an error from updatePostCaption, on the server (to answer with) and on the phone: the
 * error's own `code` when updatePostCaption set one, else read from the server's own throws, the
 * database's words (0021's booked_post_locked, 0019's account_suspended) or an older build's.
 */
export function captionEditCode(e: unknown): CaptionEditCode {
  const code = e && typeof e === "object" ? (e as { code?: unknown }).code : null;
  if (typeof code === "string" && CAPTION_EDIT_CODES.includes(code)) {
    return code as CaptionEditCode;
  }
  const m =
    e instanceof Error
      ? e.message
      : typeof e === "string"
        ? e
        : typeof (e as { message?: unknown } | null)?.message === "string"
          ? (e as { message: string }).message
          : "";
  if (/^links$|links? (aren't|are not) allowed/i.test(m)) return "links";
  if (/account_suspended/.test(m)) return "account_suspended";
  if (/booked_post_locked/.test(m)) return "booked_post_locked";
  if (/not_authorized|^Not authorized$/.test(m)) return "not_authorized";
  if (/^gone$/.test(m)) return "gone";
  return "failed";
}

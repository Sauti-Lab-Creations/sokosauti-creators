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

/**
 * The codes a failed deletePost answers with (create-v3 3.6), so the phone's Delete sheet picks its
 * words without reading server text: a suspended account (0019's guard, or deleteOwnPost's own
 * check for a booked post), someone else's post, and anything else (a network error, a timeout, a
 * read that failed) as `failed`, which the creator can try again.
 */
export type DeleteErrorCode = "account_suspended" | "not_authorized" | "failed";

/** The code of an error from deletePost, on the server (to answer with) and on the phone. */
export function deleteErrorCode(e: unknown): DeleteErrorCode {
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

/**
 * A non-GIF photo's posted shape, width over height: a sanity bound only, 1:20 to 20:1. Since
 * 1 Nov 2026 (Home is Instagram's 4:5, #41) a photo nobody cropped posts whole at its own shape
 * (3:4, 9:16, 9:19.5, a panorama), and Home's card trims it, so the bound refuses only what no
 * camera or crop makes. Was Home's 4:5 to 1.91:1 (0.79 to 1.92) before.
 */
export const PHOTO_RATIO_MIN = 1 / 20;
export const PHOTO_RATIO_MAX = 20;

/**
 * createPost's refusal for a shape its type can't have (create-v3 7). No length is refused: no kind
 * has a length limit since 1 Nov 2026 (the 90-second Reel is gone); 0025's CHECK keeps 0 to 6 h.
 */
export const SHAPE_DOES_NOT_FIT = "This post's shape or length doesn't fit its type.";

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

/** The code of an error from updatePostCaption, on the server (to answer with) and on the phone. */
export function captionEditCode(e: unknown): CaptionEditCode {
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

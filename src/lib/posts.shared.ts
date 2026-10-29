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

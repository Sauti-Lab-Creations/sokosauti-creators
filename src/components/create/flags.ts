// Switches for the create flow (what happens after the + button). Plain constants: each one is
// changed in code and shipped, never read from storage or the network, so the server and the phone
// always agree. Typed `boolean` so the code behind each side of a switch is type-checked.

/** The new launcher and composer. `false` brings back the old CreatePostSheet (rollback). */
export const CREATE_V2: boolean = true;

/** The caption contest (P1b). Not built: no tile, menu item, column or badge exists behind it. */
export const CONTEST_ENABLED: boolean = false;

/**
 * The post's location. Turned on only after migration 0020 (posts.location) is applied in
 * production: while it is off, the server never selects or writes the column, and the composer
 * hides the row.
 */
export const LOCATION_ENABLED: boolean = false;

/** Holding + for 450 ms opens the photo picker directly, skipping the launcher (day-1 check D8). */
export const PLUS_HOLD_TO_UPLOAD: boolean = true;

/**
 * The background normaliser works on other creators' videos only off mobile data, with Save-Data
 * off and with at least 4 GB of device memory, or an unknown amount, as on desktop (owner decision
 * O3).
 */
export const COMMUNITY_GATE: boolean = true;

/**
 * One frame rule per kind on every surface (create-v3 section 1, src/lib/media/frames.ts): the
 * composer's stage shows photos and videos (stored Reel) whole with the part Home shows framed, and
 * a reel (stored Video) as the Reels screen plays it; a carousel has one frame, R; Home's card is the
 * media's shape within 4:5 to 1.91:1 and filled by it, a taller or wider one trimmed (owner, 1 Nov
 * 2026, "B Instagram 4:5"; the tall-photo switch of #39 went with #40); photos post whole at their
 * own shape unless cropped; the post sheet shows all of the media and Home has the "Full" chip. Off
 * brings back each surface's own rule.
 */
export const FEED_FRAMES: boolean = true;

/**
 * The Reels tab's layout (owner, 1 Nov 2026; `reelPlace` in frames.ts): each reel whole at its own
 * shape, centred, with one chrome over it for every shape, and Full screen for a wide reel; the dock
 * hides as you swipe on (reels-fix/SPEC.md 1). Off: the pre-1 Nov slide (every reel on the whole
 * screen, the translucent dock over its bottom) under the new names. Only with FEED_FRAMES on.
 */
export const REELS_LAYOUT: boolean = true;

/** Profile grid tiles at 4:5, a thumbnail of the cover (owner decision OD-1). Off: square tiles. */
export const GRID_45: boolean = true;

/**
 * Post options and the Delete sheet (create-v3 section 3): your own posts get "⋯" on Home, the
 * post sheet and Videos, and a long press on a profile tile; Delete opens one branded sheet on
 * every surface. Off brings back phase 1b's tile delete button and its dialog (never confirm()).
 */
export const POST_MENU: boolean = true;

/**
 * "Edit caption" in Post options (v3b, 3.7): the creator edits their own post's caption, the hidden
 * title follows it, and only newly mentioned creators are told. Off: the row is hidden. The
 * "Edited" mark is migration 0025's and shows only while MEDIA_SHAPE_ENABLED is on.
 */
export const CAPTION_EDIT: boolean = true;

/**
 * Migration 0025 (create-v3 v3b, 7): createPost writes posts.media_width, media_height and
 * duration_ms, updatePostCaption stamps caption_edited_at, and the reads return them, so Home, the
 * post sheet and the Reels tab size a box before its media loads, video and reel tiles show their
 * length and the post sheet says "Edited". On since 3 Nov 2026, after 0025 was applied in
 * production (drizzle row 24). It is also the kill switch: off, the server never selects or writes
 * the columns and every surface measures media on load, so it can go off again at any time.
 */
export const MEDIA_SHAPE_ENABLED: boolean = true;

/**
 * The tools row under the stage and the Edit layer (create-v3 5.2 and 5.3): Looks, Light, Crop and
 * Preview for photos, Cover and Preview for a video. Off brings back the stage's Adjust and Cover
 * pills and the Adjust layer.
 */
export const EDIT_TOOLS: boolean = true;

/**
 * Looks and Light for photos (5.4 and 5.5), baked into the posted JPEGs. A kill switch: off, the
 * Edit layer opens on Crop only. Turned on after D2 (ctx.filter on phones, else the CPU path) and
 * D8 (skin tones).
 */
export const PHOTO_LOOKS: boolean = true;

/** Rotate in Crop (5.6). A kill switch: off, there is no Rotate button. */
export const PHOTO_ROTATE: boolean = true;

/**
 * Trim and Sound for a video or a reel (create-v3 5.7, v3b; stored Reel and Video), at any length
 * (no kind has a length limit since 1 Nov 2026): a copy-only cut whose start lands on a keyframe,
 * and Sound off, made with mediabunny into the phone's private storage (OPFS) after Post and
 * uploaded in place of the original. Phones that can't (no OPFS, too little space, a format
 * mediabunny can't copy) get Cover and Preview and the "Why are some video tools missing?" sheet.
 * A kill switch: off, the video row is Cover and Preview. Ships off until the owner's real-phone
 * check D6 passes in the installed TWA, on mediabunny 1.62.1 or newer: the 1.61.6 pin runs out of
 * memory on a crafted sample table (tests/create/videoTrimLibrary.test.ts fails if this is on
 * below 1.62.1).
 */
export const VIDEO_TRIM: boolean = false;

/**
 * The quiet normaliser (create-v3 section 4): no floating pill on any page; the creator's own
 * videos are re-encoded only off mobile data, with Save-Data off, 4 GB or more, a source of 200 MB
 * or less and 10 minutes after this phone's last post went live (`ownNormalizeAllowed`); /account
 * shows a row with Pause in own mode and /collaborations a card in community mode. Off brings back
 * the floating pill and the ungated own mode.
 */
export const NORMALIZER_QUIET: boolean = true;

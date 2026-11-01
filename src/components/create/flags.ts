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
 * composer's stage is the Home card for photos and videos (stored Reel) and the Reels screen for a
 * reel (stored Video), a carousel has one shape, the post sheet shows a tall video whole and Home
 * has the "Full" chip. Off brings back each surface's own rule.
 */
export const FEED_FRAMES: boolean = true;

/**
 * Tall photos (owner, 1 Nov 2026; reels-rename 5): a photo's Home card, post sheet box and R take
 * its own shape from 9:16 to 1.91:1, and anything that doesn't fill its box sits on plain black.
 * Off: the photo range is 4:5 to 1.91:1 again (the black matte stays). Only with FEED_FRAMES on.
 */
export const TALL_PHOTOS: boolean = true;

/**
 * The Reels tab's layout (owner, 1 Nov 2026; reels-rename 7, `reelLayout` in frames.ts): each reel
 * whole at its own shape between the top of the screen and a solid dock, its chrome over a tall reel
 * (overlay) or under a wide or square one (stacked), and Full screen for a wide reel. Off: the
 * pre-1 Nov slide (every reel on the whole screen, the translucent dock over its bottom) under the
 * new names. Only with FEED_FRAMES on.
 */
export const REELS_LAYOUT: boolean = true;

/** Profile grid tiles at 4:5, the crop Home shows (owner decision OD-1). Off: square tiles. */
export const GRID_45: boolean = true;

/**
 * Post options and the Delete sheet (create-v3 section 3): your own posts get "⋯" on Home, the
 * post sheet and Videos, and a long press on a profile tile; Delete opens one branded sheet on
 * every surface. Off brings back phase 1b's tile delete button and its dialog (never confirm()).
 */
export const POST_MENU: boolean = true;

/** "Edit caption" in Post options (v3b, 3.7). Off: the row is hidden. */
export const CAPTION_EDIT: boolean = false;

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
 * The quiet normaliser (create-v3 section 4): no floating pill on any page; the creator's own
 * videos are re-encoded only off mobile data, with Save-Data off, 4 GB or more, a source of 200 MB
 * or less and 10 minutes after this phone's last post went live (`ownNormalizeAllowed`); /account
 * shows a row with Pause in own mode and /collaborations a card in community mode. Off brings back
 * the floating pill and the ungated own mode.
 */
export const NORMALIZER_QUIET: boolean = true;

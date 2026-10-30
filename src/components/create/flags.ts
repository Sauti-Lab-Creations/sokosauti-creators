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
 * composer's stage is the Home card for photos and Reels and the Videos screen for a Video, a
 * carousel has one shape, the post sheet shows a Reel whole and Home has the "Full" chip. Off
 * brings back each surface's own rule.
 */
export const FEED_FRAMES: boolean = true;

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

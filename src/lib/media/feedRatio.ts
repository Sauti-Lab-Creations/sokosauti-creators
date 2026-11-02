// The shape a post's media box takes. The rules live in ./frames.ts (one frame rule per kind, used
// by every surface); this module keeps the older names so existing imports keep working. Full-width
// Home cards take a photo's or a video's shape within 4:5 to 1.91:1 and are filled by it, trimming a
// taller or wider one (owner, 1 Nov 2026); grid cards allow 1:2 to 2:1 and letterbox extremes on
// black.
import { GRID_MAX, GRID_MIN, HOME_MAX, HOME_MIN, clampGrid, clampHome } from "./frames";

/** The tallest feed card: 4:5. */
export const MIN_RATIO = HOME_MIN;
/** The widest feed card: 1.91:1. */
export const MAX_RATIO = HOME_MAX;

/** The tallest grid card: 1:2. */
export const GRID_MIN_RATIO = GRID_MIN;
/** The widest grid card: 2:1. */
export const GRID_MAX_RATIO = GRID_MAX;

/** Width over height, kept inside a Home card (4:5 to 1.91:1), photo or video. */
export const clampFeedRatio = clampHome;

/** Width over height, kept inside the grid card's range. */
export const clampGridRatio = clampGrid;

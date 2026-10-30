// The shape a post's media box takes. A card takes the media's native aspect ratio, so anything
// within the caps renders whole with no bars. Full-width feed cards use a 4:5 to 1.91:1 range so a
// post never exceeds the phone screen, and media beyond those caps fills the card (object-cover)
// rather than showing side bars: a 9:16 phone photo loses a little top and bottom. Grid cards allow
// 1:2 to 2:1 and letterbox extremes over a blurred copy. The create flow's stage uses the feed range,
// so what the creator frames is what the feed shows.

/** The tallest feed card: 4:5. */
export const MIN_RATIO = 4 / 5;
/** The widest feed card: 1.91:1. */
export const MAX_RATIO = 1.91;

/** The tallest grid card: 1:2. */
export const GRID_MIN_RATIO = 1 / 2;
/** The widest grid card: 2:1. */
export const GRID_MAX_RATIO = 2;

/** Width over height, kept inside the feed card's range. */
export function clampFeedRatio(r: number): number {
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, r));
}

/** Width over height, kept inside the grid card's range. */
export function clampGridRatio(r: number): number {
  return Math.min(GRID_MAX_RATIO, Math.max(GRID_MIN_RATIO, r));
}

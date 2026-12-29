// The Reels page's CSS measures (reels-fix 1.4 and 2): every slide is the whole screen (`100dvh`),
// and its reel is contained in an area that ends at the dock's top or at the screen's bottom
// (`reelPlace` in frames.ts gives the same box, pinned in tests/media/frames.test.ts). Nothing is
// measured before paint, so the server's render and the client's first one agree.
import { FEED_FRAMES, REELS_LAYOUT } from "@/components/create/flags";

/** The Reels layout is on (it needs the frame rules too). */
export const LAYOUT_ON = FEED_FRAMES && REELS_LAYOUT;

/** The dock's own height (BottomNav: 48 px targets, 16 px of padding, the hairline) at any text size. */
export const REELS_DOCK = "calc(4rem + 1px)";

/** Where a slide laid out above the dock ends: the dock with its bottom safe-area padding. */
export const REELS_DOCK_AREA = "calc(4rem + 1px + env(safe-area-inset-bottom, 0px))";

/** How far the chrome lifts: `REELS_DOCK` while the dock is shown, `0px` while it is hidden. */
export const REELS_LIFT_VAR = "--reels-lift";

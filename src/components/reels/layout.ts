// Where each reel goes on the Reels page (reels-rename 7.3): the page measures its column once
// (the screen above the dock, the top bar, the info block's budget at this text size) and each slide
// asks `slidePlace` for its reel's place in it. The numbers are frames.ts's `reelPlace`, pinned in
// tests/media/frames.test.ts; this file is the page's side of it (tests/reels/reelsPage.test.tsx).
import { FEED_FRAMES, REELS_LAYOUT } from "@/components/create/flags";
import { reelPlace, type ReelLayout } from "@/lib/media/frames";

/** The Reels layout is on (it needs the frame rules too). */
export const LAYOUT_ON = FEED_FRAMES && REELS_LAYOUT;

/** The pager, and every slide, ends at the dock's top (`--dock-h`, written by BottomNav). */
export const REELS_PAGER_HEIGHT = "calc(100dvh - var(--dock-h, 65px))";

/** What the page measures once for every slide: the column, the top bar and the info budget. */
export type ReelStage = { w: number; h: number; topBar: number; info: number };

/** The stacked caption's two lines (40 px) and the "less" row under an opened one (20 px). */
const CAPTION_LINES = 40;
const LESS_ROW = 20;

/**
 * Where a slide's media and chrome go: the reel's place in the column (`reelPlace`), or null before
 * the column is measured and with the layout off (then the media fills the slide, contained). The
 * stacked group is centred with the info block's drawn height once known.
 */
export function slidePlace(
  ratio: number | null,
  stage: ReelStage | null,
  infoHeight: number | null,
): ReelLayout | null {
  if (!LAYOUT_ON || !stage || stage.w <= 0 || stage.h <= 0) return null;
  return reelPlace(ratio, stage, {
    topBar: stage.topBar,
    info: stage.info,
    infoHeight: infoHeight ?? undefined,
  });
}

/**
 * The tallest the open caption of a stacked reel may be: what is left under the top bar once the
 * reel and the rest of the block (the budget less its 2 caption lines, plus the "less" row) are drawn.
 */
export function captionRoom(place: ReelLayout, stage: ReelStage): number {
  const rest = stage.info - CAPTION_LINES + LESS_ROW;
  return Math.floor(stage.h - stage.topBar - place.media.h - rest);
}

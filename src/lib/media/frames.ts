// One frame rule per kind (create-v3 spec section 1): every surface that shows a post's media takes
// its box from here, so the composer's stage, the strip, the cover picker, the full preview,
// JustPosted, the Home card, the post sheet and the profile grid agree. Kinds are the stored ones
// (src/lib/vocabulary.ts has the words): Home is for photos, carousels and videos (stored Reel); the
// Reels tab plays a reel (stored Video) whole on black. Pure and tested in node
// (tests/media/frames.test.ts).
//
// Home (owner, 1 Nov 2026, after #40 reached production, choosing "B Instagram 4:5": "Every card
// fills the width at Instagram's height, no black space. A tall photo or video shows its middle;
// the top and bottom are trimmed in the feed only ... Tapping Full or the post shows all of it"):
// every card, photo, carousel or video, is the full width at the media's own shape kept between
// Instagram's tallest portrait, 4:5, and its widest, 1.91:1 (`clampHome`, `homeFrame`), and the
// media FILLS it (cover, centred): no matte, no blur, no empty space. Taller than 4:5 is trimmed top
// and bottom, wider than 1.91:1 at the sides (`homeShows`, `homeTrimmed`); a shape inside the range
// fills exactly. Home's feed is the one surface that shows a part: the post sheet, the Reels tab,
// the viewers and the stored files keep everything. At Original a photo is stored whole at its own
// shape, no matte inside the file (`photoFit` "contain", `postedRatio`); R (photo 1's shape clamped
// to Home's range) is the card's shape, the frame a creator's Crop takes, and what 4:5 and 1:1 cut
// to. The composer shows the part Home shows over the whole media (`homePartIn`). The only other
// centred `object-fit: cover` on a post is the profile tile's thumbnail (OD-1). Video files are never
// cropped.
import type { Aspect, CropRect, Draft, PickedMedia } from "@/components/create/types";
import { FEED_FRAMES, GRID_45 } from "@/components/create/flags";

/**
 * The tallest Home card, photo or video alike: 4:5, Instagram's tallest portrait (owner, 1 Nov
 * 2026). A taller photo or video fills it, its top and bottom trimmed on Home only.
 */
export const HOME_MIN = 4 / 5;
/** The widest Home card, photo or video: 1.91:1, Instagram's widest. Wider is trimmed at the sides. */
export const HOME_MAX = 1.91;
/**
 * What shows around media a viewer draws whole in a box of another shape (the post sheet, the
 * composer's stage and previews, a grid card): plain black, never a blur. Never on Home, and never
 * inside a stored file.
 */
export const PHOTO_MATTE = "#000000";
/** The search masonry and "More like this" cards: 1:2 to 2:1, letterboxed over a blur. */
export const GRID_MIN = 1 / 2;
export const GRID_MAX = 2;
/**
 * A reel's composer stage shows it whole from 9:20 (a phone screen recording) to 16:9; a Home video's
 * stage too, with the part Home shows framed on it.
 */
export const VIDEO_STAGE_MIN = 9 / 20;
export const VIDEO_STAGE_MAX = 16 / 9;
/** The post sheet's tallest box, and a Video's widest there. */
export const DETAIL_MIN = 9 / 16;
export const DETAIL_MAX_VIDEO = 16 / 9;
/** The post sheet's media is at most this tall (dvh). */
export const DETAIL_MAX_HEIGHT_DVH = 72;
/** Shapes within 1 % of each other count as the same. */
export const SAME_SHAPE = 0.01;

export type FrameKind = "Photo" | "Gif" | "Reel" | "Video" | "Write";
/**
 * A box: its width over height, how the media fills it, and whether the media is cut to fit (on
 * Home: trimmed to the card, the rest one tap away in the post sheet).
 */
export type Frame = { ratio: number; fit: "cover" | "contain"; cropped: boolean };

const clamp = (r: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, r));

/**
 * Width over height, kept inside Home's card: 4:5 to 1.91:1, for a photo, carousel, GIF, Write
 * cover and video alike (owner, 1 Nov 2026), and R, the frame a post's photos are cut to when the
 * creator chooses 4:5, 1:1 or Crop.
 */
export function clampHome(r: number): number {
  return clamp(r, HOME_MIN, HOME_MAX);
}

/** A Home video longer than this (seconds) gets the Full chip too: long-form plays whole in the sheet. */
export const HOME_FULL_AFTER_SECONDS = 60;

/**
 * Whether a Home video (stored Reel) shows the "Full" chip, which opens the whole video bigger in
 * the post sheet, with controls: when its card trims it (taller than 4:5, like a 9:16 phone video,
 * or wider than 1.91:1), or when it is longer than a minute (long-form is watched in the sheet).
 * Unknown shape and length: no chip yet.
 */
export function homeFullChip(raw: number | null, seconds: number | null): boolean {
  const trims = raw !== null && raw > 0 && Number.isFinite(raw) && differs(raw, clampHome(raw));
  const long = seconds !== null && Number.isFinite(seconds) && seconds > HOME_FULL_AFTER_SECONDS;
  return trims || long;
}

/** Width over height, kept inside the grid cards' range. */
export function clampGrid(r: number): number {
  return clamp(r, GRID_MIN, GRID_MAX);
}

/** The native ratio, or null when the size isn't known (0, missing or not a number). */
function rawRatio(w: number, h: number): number | null {
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? w / h : null;
}

/** Whether a box of `ratio` cuts (or bars) media of `raw`: more than 1 % apart. */
export function differs(raw: number, ratio: number): boolean {
  return ratio > 0 && Math.abs(raw - ratio) / ratio > SAME_SHAPE;
}

function frame(raw: number | null, ratio: number, fit: Frame["fit"]): Frame {
  return { ratio, fit, cropped: raw !== null && differs(raw, ratio) };
}

/** The box when the size is unknown: 16:9 for a Video, 4:5 for everything else. */
function unknownRatio(kind: FrameKind): number {
  return kind === "Video" ? 16 / 9 : HOME_MIN;
}

/**
 * The Home card for a post of this kind and native size (owner, 1 Nov 2026, "B Instagram 4:5"): the
 * full width at the media's own shape kept within 4:5 to 1.91:1 (`clampHome`), the same for a
 * photo, a carousel (photo 1's shape), a GIF, a Write cover and a video (stored Reel), with the
 * media filling it ("cover", centred). `cropped`: the card trims the media (more than 1 % from its
 * shape: taller than 4:5, top and bottom; wider than 1.91:1, the sides); the post sheet shows all of
 * it. Unknown size: 4:5, nothing known to trim yet. Throws for "Video" (a reel lives in the Reels
 * tab, never on Home).
 */
export function homeFrame(kind: FrameKind, w: number, h: number): Frame {
  if (kind === "Video") throw new Error("A reel (stored Video) is never on Home");
  const raw = rawRatio(w, h);
  return frame(raw, raw === null ? unknownRatio(kind) : clampHome(raw), "cover");
}

/** A valid shape: a finite width over height above 0. */
const shapeOk = (r: number | null | undefined): r is number =>
  typeof r === "number" && Number.isFinite(r) && r > 0;

/**
 * The part of media of shape `raw` a box of shape `box` shows when the media fills it (cover,
 * centred), as fractions of the media: a taller one loses its top and bottom equally, a wider one
 * its sides. The whole media ({0, 0, 1, 1}) when the shapes match or one is unknown.
 */
export function homeShows(
  raw: number | null | undefined,
  box: number | null | undefined,
): CropRect {
  if (!shapeOk(raw) || !shapeOk(box) || raw === box) return { x: 0, y: 0, w: 1, h: 1 };
  if (raw < box) {
    const h = raw / box;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = box / raw;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

/**
 * How much of media of shape `raw` a filled box of shape `box` trims, 0 to 1 (a 9:16 video in its
 * 4:5 Home card: 0.297, about 30 %). 0 when one shape is unknown.
 */
export function homeTrimmed(
  raw: number | null | undefined,
  box: number | null | undefined,
): number {
  const part = homeShows(raw, box);
  return 1 - part.w * part.h;
}

/**
 * Where the part Home shows lies over media of shape `raw` drawn whole (contain) in a box of shape
 * `box` (the composer's stage, the cover picker, the full preview), as fractions of that box, for a
 * Home card of shape `card` (`clampHome(raw)` for a single photo or a video; R, photo 1's, for a
 * carousel's slide). Null when the card shows all of it (within 1 %) or a shape is unknown.
 */
export function homePartIn(
  raw: number | null | undefined,
  card: number | null | undefined,
  box: number | null | undefined,
): CropRect | null {
  if (!shapeOk(raw) || !shapeOk(card) || !shapeOk(box) || !differs(raw, card)) return null;
  const media = wholeIn(raw, box);
  const part = homeShows(raw, card);
  return {
    x: media.x + part.x * media.w,
    y: media.y + part.y * media.h,
    w: part.w * media.w,
    h: part.h * media.h,
  };
}

/**
 * A Home card on a `vw` px wide screen for media of shape `raw` (owner, 1 Nov 2026): the card (full
 * width up to 480, at most 4:5 tall), where the media is drawn to fill it (cover, centred: past the
 * card's edges one way when it is trimmed) and how much of it the card trims. Pure, for the tests
 * and for surfaces that measure.
 */
export function homeCardLayout(
  raw: number,
  vw: number,
): {
  card: { w: number; h: number };
  media: { x: number; y: number; w: number; h: number };
  trimmed: number;
} {
  const ratio = homeFrame("Photo", raw, 1).ratio;
  const card = homeCardSize(ratio, vw);
  const shape = shapeOk(raw) ? raw : ratio;
  // Cover: as wide as the card for a taller shape, as tall as it for a wider one.
  const w = shape < ratio ? card.w : card.h * shape;
  const h = shape < ratio ? card.w / shape : card.h;
  return {
    card,
    media: { x: (card.w - w) / 2, y: (card.h - h) / 2, w, h },
    trimmed: homeTrimmed(shape, ratio),
  };
}

/** A size known before the media has loaded: width and height in pixels. */
export type KnownSize = { w: number; h: number } | null | undefined;

/**
 * A Home card's box before its media has loaded (reels-rename 5.3), from the first source known:
 * 1. `initial`, a ratio the caller knows (JustPosted's own prepared files);
 * 2. `stored`, the size saved with the post (migration 0025, once v3b is merged and on);
 * 3. `header`, the size read from the image header while the photo loads, or a video's poster
 *    while it loads (`pollImageSize`);
 * 4. 4:5.
 * Each goes through Home's frame, so a 9:19.5 photo and a 9:16 video start at 4:5 and a 16:9 video
 * at 16:9.
 */
export function firstPaintRatio(
  kind: FrameKind,
  sources: { initial?: number | null; stored?: KnownSize; header?: KnownSize },
): number {
  const { initial, stored, header } = sources;
  if (initial !== null && initial !== undefined && initial > 0 && Number.isFinite(initial)) {
    return homeFrame(kind, initial, 1).ratio;
  }
  for (const size of [stored, header]) {
    if (size && rawRatio(size.w, size.h) !== null) return homeFrame(kind, size.w, size.h).ratio;
  }
  return homeFrame(kind, 0, 0).ratio;
}

/**
 * The photo ratio R of a draft: 0.8, 1, or Original = clampHome(photo 1 after rotation), Home's 4:5
 * to 1.91:1 (owner, 1 Nov 2026): the Home card's shape, the frame the Crop tool offers (so a creator
 * chooses which part Home shows by cropping) and what 4:5 and 1:1 cut every photo to. At Original a
 * photo the creator hasn't cropped posts whole at its own shape (`photoFit`, `postedRatio`), never
 * inside R on a matte. A GIF first posts uncut, so R is its own clamped shape (the Home card follows
 * slide 1).
 */
export function postRatio(
  aspect: Aspect,
  first: { width: number; height: number; gif?: boolean } | null | undefined,
): number {
  const raw = first ? rawRatio(first.width, first.height) : null;
  if (first?.gif && raw !== null) return clampHome(raw);
  if (aspect === "4:5") return 4 / 5;
  if (aspect === "1:1") return 1;
  return raw === null ? HOME_MIN : clampHome(raw);
}

/**
 * Whether a draft's R is a GIF's own shape (a GIF first posts uncut), so the aspect can't change
 * it: the composer says so instead of offering a shape it wouldn't apply.
 */
export function gifSetsShape(draft: Pick<Draft, "media">): boolean {
  const first = draft.media.find((m) => m.type === "photo");
  return first?.type === "photo" && !!first.gif && rawRatio(first.width, first.height) !== null;
}

/** R for a draft's photos: from its first photo, or 4:5 with none. */
export function draftPhotoRatio(draft: Pick<Draft, "media" | "aspect">): number {
  const first = draft.media.find((m) => m.type === "photo");
  return postRatio(draft.aspect, first?.type === "photo" ? first : null);
}

/**
 * The composer stage box (replaces composerLogic.stageRatio and stageFit): the media whole, as it
 * posts, so the creator sees all of it with the part Home shows framed on it (`homePartIn`). A reel
 * (stored Video) and a Home video (stored Reel) show whole from 9:20 to 16:9 ("contain"; a Home
 * video's `cropped` says its card trims it). Photos take photo 1's posted shape (`postedRatio`: its
 * own when it posts whole, else R) from 9:20 to 1.91:1, each photo shown whole in it; `cropped`
 * says Home trims photo 1.
 */
export function stageFrame(
  draft: Pick<Draft, "kind" | "media" | "aspect"> & Partial<Pick<Draft, "crops">>,
): Frame {
  const first: PickedMedia | undefined = draft.media[0];
  if (!first) return { ratio: HOME_MIN, fit: "cover", cropped: false };
  const raw = rawRatio(first.width, first.height);
  if (first.type === "video") {
    if (draft.kind === "Video") {
      return frame(
        raw,
        raw === null ? 16 / 9 : clamp(raw, VIDEO_STAGE_MIN, VIDEO_STAGE_MAX),
        "contain",
      );
    }
    return {
      ratio: raw === null ? HOME_MIN : clamp(raw, VIDEO_STAGE_MIN, VIDEO_STAGE_MAX),
      fit: "contain",
      cropped: homeFrame("Reel", first.width, first.height).cropped,
    };
  }
  const R = draftPhotoRatio(draft);
  const posted = postedRatio(draft.aspect, first, R, draft.crops?.[first.key]);
  return {
    ratio: clamp(posted, VIDEO_STAGE_MIN, HOME_MAX),
    fit: "contain",
    cropped: differs(posted, R),
  };
}

/**
 * How a photo posts against the post's frame R (owner, 30 Oct 2026: nothing is cut unless the
 * creator chooses to; 1 Nov 2026: no matte inside a file). "contain": it posts whole, baked at its
 * own shape, which happens at Original to a photo the creator hasn't cropped whose shape is more than
 * 1 % from R (photo 1 past Home's 4:5 to 1.91:1, like a 3:4, 9:16 or 9:19.5 phone photo, or another
 * carousel slide); Home's card then shows its R-shaped middle. "cover": it is cut to R, at 4:5 or
 * 1:1, with the creator's own crop (which chooses the part Home shows), or already R's shape. A GIF
 * is never cut (it posts as it is), so it is "contain" whenever its shape isn't R. FEED_FRAMES off:
 * every photo fills its box, as before.
 */
export function photoFit(
  aspect: Aspect,
  photo: { width: number; height: number; gif?: boolean },
  ratio: number,
  crop?: CropRect | null,
): Frame["fit"] {
  if (!FEED_FRAMES) return "cover";
  const raw = rawRatio(photo.width, photo.height);
  if (raw === null || !differs(raw, ratio)) return "cover";
  if (photo.gif) return "contain";
  return aspect === "original" && !crop ? "contain" : "cover";
}

/**
 * The shape of the file a photo posts as: its own when it posts whole (`photoFit` "contain"), else
 * R. Never a matte: the file is the photo, or the creator's frame of it.
 */
export function postedRatio(
  aspect: Aspect,
  photo: { width: number; height: number; gif?: boolean },
  ratio: number,
  crop?: CropRect | null,
): number {
  const raw = rawRatio(photo.width, photo.height);
  return raw !== null && photoFit(aspect, photo, ratio, crop) === "contain" ? raw : ratio;
}

/**
 * Where media of shape `raw` sits when shown whole (contain) in a box of shape `box`, as fractions
 * of the box: left, top, width and height.
 */
export function wholeIn(raw: number, box: number): CropRect {
  if (!(raw > 0 && box > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  if (raw > box) {
    const h = box / raw;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = raw / box;
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

/**
 * How a viewer that shows everything (the post sheet) fits a photo file in its box: "cover" when
 * the file is within 1 % of the box (nothing is cut), else "contain" on the black matte, so a file of
 * another shape is never cut there. Home's card fills instead (`homeFrame`). Unknown until the file
 * loads: "cover" (nothing shows yet). FEED_FRAMES off: the old cover.
 */
export function viewFit(
  raw: number | null | undefined,
  box: number | null | undefined,
): Frame["fit"] {
  if (!FEED_FRAMES || !raw || !box || !(raw > 0) || !(box > 0)) return "cover";
  return differs(raw, box) ? "contain" : "cover";
}

/**
 * Post sheet box: Photo, Gif, Write and a video (stored Reel) clamp(r, 9/16, 1.91), a reel (stored
 * Video) clamp(r, 9/16, 16/9), all contain: the sheet shows media whole and up to 9:16, taller than
 * Home's 4:5 card, so it is where a viewer sees all of a photo or video Home trims (tapping a Home
 * photo, or a Home video's Full chip, opens it). Photo files keep their own shapes.
 */
export function detailFrame(kind: FrameKind, w: number, h: number): Frame {
  const raw = rawRatio(w, h);
  if (raw === null) return { ratio: unknownRatio(kind), fit: "contain", cropped: false };
  const ratio =
    kind === "Reel"
      ? clamp(raw, DETAIL_MIN, HOME_MAX)
      : kind === "Video"
        ? clamp(raw, DETAIL_MIN, DETAIL_MAX_VIDEO)
        : clamp(raw, DETAIL_MIN, HOME_MAX);
  return frame(raw, ratio, "contain");
}

/** Profile tile: 4:5 (GRID_45) or 1:1, cover, centred: a thumbnail (OD-1); the post opens whole. */
export function tileFrame(): Frame {
  return { ratio: GRID_45 ? 4 / 5 : 1, fit: "cover", cropped: false };
}

// ---- the Reels tab (reels-rename 7.3; owner, 1 Nov 2026: full screen, edge to edge, organized) ----

/** The Reels column is as wide as the dock: the screen, up to 480 px, centred on black. */
export const REEL_STAGE_MAX_W = 480;
/** The top bar over a reel: 24 px of padding and the 48 px controls (plus the safe area). */
export const REEL_TOP_BAR = 72;
/**
 * The stacked info block's budget: creator row 40, 8, caption 40, 4, paid label 20, 8, actions 56,
 * 8. A reel is stacked only when its media and this fit under the top bar.
 */
export const REEL_INFO = 184;
/** The dock's height at the default text size: 48 px targets, 16 px of padding and the hairline. */
export const REEL_DOCK_H = 65;
/** A reel this wide or wider (width over height) gets Full screen. */
export const REEL_WIDE = 1.2;
/** The shape a reel is laid out at before its size is known (no stored size, poster or metadata). */
export const REEL_UNKNOWN = 9 / 16;

/**
 * Where a reel sits in the Reels tab. "overlay": the media fills the stage one way, centred, with the
 * rail and caption over its lower part. "stacked": the media is full width with the info block
 * (creator row, caption, paid label, one row of actions) under it on black, the two centred together
 * under the top bar. `wide`: the actions end with Full screen.
 */
export type ReelLayout = {
  stage: { w: number; h: number };
  media: { w: number; h: number; x: number; y: number };
  layout: "overlay" | "stacked";
  wide: boolean;
};

/**
 * A reel of shape `r` in a stage of `stage.w` × `stage.h` (the column between the top of the screen
 * and the dock): contained, never cut. Stacked when the media and the info block's budget `info` fit
 * under the top bar, else overlay. `infoHeight` is the block's drawn height, which centres the
 * stacked group (the budget when unknown). A bad `r` is laid out at 9:16.
 */
export function reelPlace(
  r: number | null | undefined,
  stage: { w: number; h: number },
  opts: { topBar?: number; info?: number; infoHeight?: number } = {},
): ReelLayout {
  const shape = r && Number.isFinite(r) && r > 0 ? r : REEL_UNKNOWN;
  const topBar = opts.topBar ?? REEL_TOP_BAR;
  const info = opts.info ?? REEL_INFO;
  const sw = Math.max(0, stage.w);
  const sh = Math.max(0, stage.h);
  const fullWidth = sh === 0 || shape >= sw / sh;
  const w = fullWidth ? sw : sh * shape;
  const h = fullWidth ? sw / shape : sh;
  const stacked = h + info <= sh - topBar;
  const block = opts.infoHeight ?? info;
  // A stacked group taller than the room under the bar (an opened caption, large text) keeps its
  // actions above the dock: the reel's top slides under the bar instead.
  const room = sh - topBar - (h + block);
  const y = stacked
    ? room >= 0
      ? topBar + room / 2
      : Math.max(0, sh - (h + block))
    : (sh - h) / 2;
  return {
    stage: { w: sw, h: sh },
    media: { w, h, x: (sw - w) / 2, y },
    layout: stacked ? "stacked" : "overlay",
    wide: shape >= REEL_WIDE,
  };
}

/**
 * The Reels tab on a `vw` × `vh` screen with a `dockH` dock: the stage is min(vw, 480) wide and
 * vh − dockH tall (nothing plays under the dock), and the reel is placed in it by `reelPlace`.
 * `topBar` is 72 px plus the top safe area; `info` the stacked block's budget, 184 px.
 */
export function reelLayout({
  r,
  vw,
  vh,
  dockH,
  topBar = REEL_TOP_BAR,
  info = REEL_INFO,
}: {
  r: number | null | undefined;
  vw: number;
  vh: number;
  dockH: number;
  topBar?: number;
  info?: number;
}): ReelLayout {
  return reelPlace(r, { w: Math.min(vw, REEL_STAGE_MAX_W), h: vh - dockH }, { topBar, info });
}

/** Where a ratio-`r` reel sits on a `vw` × `vh` Reels screen (contain): its band's top and height. */
export function videosBand(r: number, vw: number, vh: number): { top: number; height: number } {
  if (!(r > 0) || vw <= 0 || vh <= 0) return { top: 0, height: Math.max(0, vh) };
  const height = Math.min(vh, vw / r);
  return { top: (vh - height) / 2, height };
}

/** The largest crop of `ratio` centred in a `width` × `height` image: the default framing. */
export function centerCrop(width: number, height: number, ratio: number): CropRect {
  if (width <= 0 || height <= 0) return { x: 0, y: 0, w: width, h: height };
  let w = width;
  let h = width / ratio;
  if (h > height) {
    h = height;
    w = height * ratio;
  }
  w = Math.round(w);
  h = Math.round(h);
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

/** Keeps a crop inside the image, at least 1 px each way, in whole pixels. */
export function clampCrop(c: CropRect, width: number, height: number): CropRect {
  const w = Math.max(1, Math.min(Math.round(c.w), width));
  const h = Math.max(1, Math.min(Math.round(c.h), height));
  const x = Math.max(0, Math.min(Math.round(c.x), width - w));
  const y = Math.max(0, Math.min(Math.round(c.y), height - h));
  return { x, y, w, h };
}

/**
 * Keeps a crop's centre and zoom at a new ratio, clamped inside the image. The zoom is how much
 * smaller the crop is than the largest crop of its shape (1× to 3× in Adjust).
 */
export function refitCrop(
  crop: CropRect,
  imgW: number,
  imgH: number,
  oldRatio: number,
  newRatio: number,
): CropRect {
  if (imgW <= 0 || imgH <= 0 || crop.w <= 0 || crop.h <= 0) return centerCrop(imgW, imgH, newRatio);
  const oldBase = centerCrop(imgW, imgH, oldRatio);
  const zoom = clamp(oldBase.w / crop.w, 1, 3);
  const base = centerCrop(imgW, imgH, newRatio);
  const w = base.w / zoom;
  const h = base.h / zoom;
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  return clampCrop({ x: cx - w / 2, y: cy - h / 2, w, h }, imgW, imgH);
}

const NAMES: Array<[number, string]> = [
  [4 / 5, "4:5"],
  [1, "1:1"],
  [3 / 2, "3:2"],
  [4 / 3, "4:3"],
  [16 / 9, "16:9"],
  [1.91, "1.91:1"],
  [9 / 16, "9:16"],
];

/** "4:5", "1:1", "3:2", "4:3", "16:9", "1.91:1", "9:16", else two decimals ("1.62:1"). */
export function ratioName(r: number): string {
  for (const [value, name] of NAMES) if (!differs(r, value)) return name;
  return `${r.toFixed(2)}:1`;
}

// ---- the story viewer (creators-social SPEC §8.1: whole, always) ----

/** A story drawn at least this share of the screen's height is "tall": the chrome goes over it. */
export const STORY_TALL = 0.78;
/** The lane and author row a plate is placed under (no glass over a plate). */
export const STORY_TOP = 70;
/** The footer a plate keeps clear: Message, or Seen by / Add / Delete (44 px, 14 px under it). */
export const STORY_FOOT = 72;
/** Without a footer: the 16 px bottom inset and the caption's 4 px gap. */
export const STORY_NO_FOOT = 20;
/** A plate's caption: 14 px under the picture, then 22 px a line (at most 3). */
export const STORY_CAP_GAP = 14;
export const STORY_CAP_LINE = 22;
/** The shape a story is laid out at until its file's size is known (`stories` stores none, Q6). */
export const STORY_UNKNOWN = 9 / 16;

export type StoryPlace = {
  /** "tall": centred, the chrome over it on glass; "plate": the caption under it on black. */
  kind: "tall" | "plate";
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * Where a `w` × `h` story sits in a `W` × `H` viewer column (the screen, at most 480 px wide, on
 * black). Every story is whole at its own shape, the largest that fits: nothing is trimmed at any
 * shape, never a fill or a blur. Tall (drawn height ≥ 78 % of the screen): centred. Anything wider is
 * a plate: full width, the picture and its caption (`capLines`) one group centred between the top
 * chrome and the footer (`footH`), 8 px above true centre. A size that isn't known yet is laid out at
 * 9:16.
 */
export function storyPlace(
  W: number,
  H: number,
  w: number,
  h: number,
  { capLines = 0, footH = STORY_FOOT }: { capLines?: number; footH?: number } = {},
): StoryPlace {
  const sw = Math.max(0, W);
  const sh = Math.max(0, H);
  const r = w > 0 && h > 0 && Number.isFinite(w / h) ? w / h : STORY_UNKNOWN;
  const width = Math.min(sw, sh * r);
  const height = width / r;
  const left = (sw - width) / 2;
  if (height >= sh * STORY_TALL)
    return { kind: "tall", left, top: (sh - height) / 2, width, height };
  const lines = Math.max(0, Math.min(3, Math.floor(capLines)));
  const group = height + (lines ? STORY_CAP_GAP + lines * STORY_CAP_LINE : 0);
  const free = sh - footH - STORY_TOP;
  return {
    kind: "plate",
    left,
    top: STORY_TOP + Math.max(0, (free - group) / 2 - 8),
    width,
    height,
  };
}

// ---- sizes in CSS px (section 1.3), for tests and for surfaces that measure ----

/** The stage at `ratio` on a vw × vh screen: min(100% − 32, min(56dvh, 520px) × ratio) wide. */
export function stageSize(ratio: number, vw: number, vh: number): { w: number; h: number } {
  const w = Math.min(Math.min(vw, 480) - 32, Math.min(0.56 * vh, 520) * ratio);
  return { w, h: w / ratio };
}

/** The cover picker's box: min(280, 100% − 32, min(50dvh, 420px) × ratio) wide, never distorted. */
export function coverSize(ratio: number, vw: number, vh: number): { w: number; h: number } {
  const w = Math.min(280, Math.min(vw, 480) - 32, Math.min(0.5 * vh, 420) * ratio);
  return { w, h: w / ratio };
}

/** The post sheet's box: min(width − 24, 72dvh × ratio) wide. */
export function detailSize(ratio: number, vw: number, vh: number): { w: number; h: number } {
  const w = Math.min(Math.min(vw, 480) - 24, (DETAIL_MAX_HEIGHT_DVH / 100) * vh * ratio);
  return { w, h: w / ratio };
}

/**
 * A Home card at `ratio`: the full width, up to 480, and at most 5/4 of it tall since the ratio is
 * Home's (4:5 to 1.91:1): 360 × 450 at most on a 360 px phone, 412 × 515 on a 412 px one, the media
 * filling it.
 */
export function homeCardSize(ratio: number, vw: number): { w: number; h: number } {
  const w = Math.min(vw, 480);
  return { w, h: w / ratio };
}

/** A profile tile: 3 columns with 2 px gaps. */
export function tileSize(vw: number): { w: number; h: number } {
  const w = (Math.min(vw, 480) - 4) / 3;
  return { w, h: w / tileFrame().ratio };
}

// One frame rule per kind (create-v3 spec section 1): every surface that shows a post's media takes
// its box from here, so the composer's stage, the strip, the cover picker, the full preview,
// JustPosted, the Home card, the post sheet and the profile grid agree. Home is for photos,
// carousels and Reels (4:5 to 1.91:1, filled); Videos plays a Video whole on black. A carousel has
// one shape (R, from photo 1) for every photo. Pure and tested in node (tests/media/frames.test.ts).
//
// Nothing is cut unless the creator chooses to crop (owner, 30 Oct 2026). At Original a photo whose
// shape isn't R is shown and baked whole inside R over a soft fill made from the photo itself
// (`photoFit`, `wholeBox`); 4:5, 1:1 and a creator's own crop fill R. Viewers show a photo file
// whole when it isn't within 1 % of their box (`viewFit`); the only centred `object-fit: cover`
// left is the profile tile's thumbnail and Home's 4:5 window on a tall Reel. Video files are never
// cropped.
import type { Aspect, CropRect, Draft, PickedMedia } from "@/components/create/types";
import { FEED_FRAMES, GRID_45 } from "@/components/create/flags";

/** The tallest Home card: 4:5. */
export const HOME_MIN = 4 / 5;
/** The widest Home card: 1.91:1. */
export const HOME_MAX = 1.91;
/** The search masonry and "More like this" cards: 1:2 to 2:1, letterboxed over a blur. */
export const GRID_MIN = 1 / 2;
export const GRID_MAX = 2;
/** A Video's composer stage shows it whole from 9:20 (a phone screen recording) to 16:9. */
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
/** A box: its width over height, how the media fills it, and whether the media is cut to fit. */
export type Frame = { ratio: number; fit: "cover" | "contain"; cropped: boolean };

const clamp = (r: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, r));

/** Width over height, kept inside Home's range (the old `clampFeedRatio`). */
export function clampHome(r: number): number {
  return clamp(r, HOME_MIN, HOME_MAX);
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

/** Home card box for a post of this kind and native size. Throws for "Video" (never on Home). */
export function homeFrame(kind: FrameKind, w: number, h: number): Frame {
  if (kind === "Video") throw new Error("A Video is never on Home");
  const raw = rawRatio(w, h);
  return frame(raw, raw === null ? unknownRatio(kind) : clampHome(raw), "cover");
}

/**
 * The photo ratio R of a draft: 0.8, 1, or Original = clampHome(photo 1 after rotation). A GIF
 * first posts uncut, so R is its own clamped shape (the Home card follows slide 1).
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
 * The composer stage box (replaces composerLogic.stageRatio and stageFit). A Video and a Reel show
 * whole, from 9:20 to 16:9, contained (a Reel's `cropped` says Home cuts it, so the stage outlines
 * the part Home shows); photos take R, each slide fitted by `photoFit`.
 */
export function stageFrame(draft: Pick<Draft, "kind" | "media" | "aspect">): Frame {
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
  return frame(raw, draftPhotoRatio(draft), "cover");
}

/**
 * How a photo fills the post's box R (owner, 30 Oct 2026: nothing is cut unless the creator
 * chooses to). "contain": it is shown and baked whole inside R over a soft fill, which happens at
 * Original to a photo the creator hasn't cropped whose shape is more than 1 % from R (another
 * carousel slide, or photo 1 past Home's 4:5 to 1.91:1). "cover": it fills R, at 4:5 or 1:1, with
 * the creator's own crop, or already R's shape. A GIF is never cut (it posts as it is), so it is
 * contained whenever its shape isn't R. FEED_FRAMES off: every photo fills its box, as before.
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
 * The box a whole `w` × `h` photo is baked into at `ratio`: the photo's own size, grown on one
 * side to R's shape, so the photo fills it one way and the fill shows on the other.
 */
export function wholeBox(w: number, h: number, ratio: number): { w: number; h: number } {
  if (!(w > 0 && h > 0 && ratio > 0)) return { w: Math.max(0, w), h: Math.max(0, h) };
  return w / h > ratio ? { w, h: w / ratio } : { w: h * ratio, h };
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
 * The part of a Reel Home shows (its centred `clampHome` window), over the Reel shown whole in a
 * box of shape `box`, as fractions of the box; null when Home shows it all.
 */
export function homeWindow(raw: number, box: number): CropRect | null {
  if (!(raw > 0)) return null;
  const home = clampHome(raw);
  if (!differs(raw, home)) return null;
  const media = wholeIn(raw, box);
  const w = home > raw ? media.w : media.w * (home / raw);
  const h = home > raw ? media.h * (raw / home) : media.h;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/**
 * How a viewer (the Home card, the post sheet) fits a photo file in its box: "cover" when the file
 * is within 1 % of the box (baked to it, so nothing is cut), else "contain" over a soft fill, so an
 * older post of another shape is never cut either. Unknown until the file loads: "cover" (nothing
 * shows yet). FEED_FRAMES off: Home's old cover.
 */
export function viewFit(
  raw: number | null | undefined,
  box: number | null | undefined,
): Frame["fit"] {
  if (!FEED_FRAMES || !raw || !box || !(raw > 0) || !(box > 0)) return "cover";
  return differs(raw, box) ? "contain" : "cover";
}

// ---- the soft fill behind a whole photo (the bake's, and the composer's preview of it) ----

/** The fill is the photo drawn this small on its long edge, then scaled back up. */
export const FILL_EDGE = 12;
/** The black laid over the fill, so the photo stands out from it. */
export const FILL_DIM = 0.3;

/** The fill's small size for a box of `ratio`: FILL_EDGE on its long edge. */
export function fillSize(ratio: number): { w: number; h: number } {
  if (!(ratio > 0)) return { w: FILL_EDGE, h: FILL_EDGE };
  return ratio >= 1
    ? { w: FILL_EDGE, h: Math.max(1, Math.round(FILL_EDGE / ratio)) }
    : { w: Math.max(1, Math.round(FILL_EDGE * ratio)), h: FILL_EDGE };
}

/**
 * Post sheet box: Photo, Gif and Write clampHome; a Reel clamp(r, 9/16, 1.91) and a Video
 * clamp(r, 9/16, 16/9), all contain, so the sheet is where a viewer sees a tall Reel whole.
 */
export function detailFrame(kind: FrameKind, w: number, h: number): Frame {
  const raw = rawRatio(w, h);
  if (raw === null) return { ratio: unknownRatio(kind), fit: "contain", cropped: false };
  const ratio =
    kind === "Reel"
      ? clamp(raw, DETAIL_MIN, HOME_MAX)
      : kind === "Video"
        ? clamp(raw, DETAIL_MIN, DETAIL_MAX_VIDEO)
        : clampHome(raw);
  return frame(raw, ratio, "contain");
}

/** Profile tile: 4:5 (GRID_45) or 1:1, cover, centred. */
export function tileFrame(): Frame {
  return { ratio: GRID_45 ? 4 / 5 : 1, fit: "cover", cropped: false };
}

/** Where a ratio-`r` video sits on a `vw` × `vh` Videos screen (contain): its band's top and height. */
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

/** A Home card at `ratio`: the full width, up to 480. */
export function homeCardSize(ratio: number, vw: number): { w: number; h: number } {
  const w = Math.min(vw, 480);
  return { w, h: w / ratio };
}

/** A profile tile: 3 columns with 2 px gaps. */
export function tileSize(vw: number): { w: number; h: number } {
  const w = (Math.min(vw, 480) - 4) / 3;
  return { w, h: w / tileFrame().ratio };
}

// The composer's pure rules (spec S3 to S12): the stage's shape and crop, the title and Post label,
// the caption counter and accessory buttons, the keyboard state, what a Post problem points at,
// photo reorder, the Adjust layer's pan and zoom, the cover filmstrip and where the handoff lands.
// The components stay thin over these, and tests/create/composerLogic.test.ts runs them in node.
import { collabPostLabel, collabTitle, collabUnfunded } from "./collabLabels";
import { kindLabel, kindNoun, t } from "./copy";
import type { Aspect, CropRect, Draft, PickedPhoto, PostKind, Problem } from "./types";
import { aspectRatio, centerCrop, clampCrop } from "@/lib/create/compressImage";
import { MAX_PHOTOS } from "@/lib/create/inferType";
import { clampFeedRatio } from "@/lib/media/feedRatio";
import {
  VIDEO_STAGE_MAX,
  VIDEO_STAGE_MIN,
  draftPhotoRatio,
  photoFit,
  stageFrame,
  wholeIn,
} from "@/lib/media/frames";
import { FEED_FRAMES } from "./flags";
import type { PaidLabel } from "@/lib/paidLabel";
import { MAX_CAPTION_LENGTH } from "@/lib/posts.shared";

// ---- the stage (S5 item 3; create-v3 1.2: thin wrappers over src/lib/media/frames.ts) ----

/** A Video's stage shows it whole from 9:20 (9:16 before FEED_FRAMES) to 16:9 (object-contain). */
export const VIDEO_MIN_RATIO = FEED_FRAMES ? VIDEO_STAGE_MIN : 9 / 16;
export const VIDEO_MAX_RATIO = VIDEO_STAGE_MAX;

/** The stage's height cap: past it the stage narrows to keep its shape, centred. */
export const STAGE_MAX_HEIGHT = "min(56dvh, 520px)";

/**
 * Width over height of the stage box for a draft (frames.ts `stageFrame`): the media whole, as it
 * posts, with the part Home's card shows framed on it; a reel as the Reels tab plays it.
 */
export function stageRatio(
  draft: Pick<Draft, "kind" | "media" | "aspect"> & Partial<Pick<Draft, "crops">>,
): number {
  if (FEED_FRAMES) return stageFrame(draft).ratio;
  const first = draft.media[0];
  if (!first) return 4 / 5;
  if (first.type === "video") {
    const r = first.width > 0 && first.height > 0 ? first.width / first.height : null;
    if (draft.kind === "Video") {
      return r ? Math.min(VIDEO_MAX_RATIO, Math.max(VIDEO_MIN_RATIO, r)) : 16 / 9;
    }
    return r ? clampFeedRatio(r) : 4 / 5;
  }
  // A GIF posts as it is, so the card takes its own clamped shape.
  if (first.gif && first.width > 0 && first.height > 0) {
    return clampFeedRatio(first.width / first.height);
  }
  return aspectRatio(draft.aspect, first.width, first.height);
}

/**
 * The ratio a photo is framed at: R, photo 1's shape within Home's 4:5 to 1.91:1, for every photo
 * of the post (FEED_FRAMES): the Crop window, and the file's shape unless the photo posts whole at
 * its own (`slideFit` "contain"); before, each photo kept its own shape at Original.
 */
export function slideRatio(
  draft: Pick<Draft, "media" | "aspect">,
  photo: Pick<PickedPhoto, "width" | "height">,
): number {
  return FEED_FRAMES
    ? draftPhotoRatio(draft)
    : aspectRatio(draft.aspect, photo.width, photo.height);
}

/**
 * The cover box's shape (create-v3 1.4 item 8): the whole frame, as the cover is captured, kept
 * between 9:20 and 16:9; before FEED_FRAMES, the stage's shape.
 */
export function coverBoxRatio(draft: Pick<Draft, "kind" | "media" | "aspect">): number {
  const clip = draft.media[0];
  if (!FEED_FRAMES || clip?.type !== "video" || !(clip.width > 0 && clip.height > 0)) {
    return stageRatio(draft);
  }
  return Math.min(VIDEO_STAGE_MAX, Math.max(VIDEO_STAGE_MIN, clip.width / clip.height));
}

/** The skeleton's shape while the pick is read (S3): 4:5 for any pick (9:16 for a video before). */
export function readingRatio(files: readonly Pick<File, "type">[]): number {
  if (FEED_FRAMES) return 4 / 5;
  return files.some((f) => f.type.startsWith("video/")) ? 9 / 16 : 4 / 5;
}

/** The stage's CSS width for a ratio: full width, or narrower once the height cap is reached. */
export function stageWidth(ratio: number): string {
  return `min(100%, calc(${STAGE_MAX_HEIGHT} * ${Number(ratio.toFixed(4))}))`;
}

/** The aspect's short name: "4:5", "1:1" or "Original". */
export function aspectName(aspect: Aspect): string {
  if (aspect === "4:5") return t("aspect.45");
  if (aspect === "1:1") return t("aspect.11");
  return t("aspect.orig");
}

/**
 * Whether the stage fills its box (the feed's object-cover) or shows the media whole: a Video, and
 * with FEED_FRAMES a Reel too (the owner, 30 Oct 2026: the creator sees all of what they picked; 1
 * Nov 2026: with the part Home's 4:5 to 1.91:1 card shows framed on it).
 */
export function stageFit(kind: PostKind): "cover" | "contain" {
  return kind === "Video" || (FEED_FRAMES && kind === "Reel") ? "contain" : "cover";
}

/**
 * How a photo posts against R (frames.ts `photoFit`): whole at its own shape ("contain") at
 * Original when its shape isn't R and the creator hasn't cropped it, else framed at R ("cover").
 */
export function slideFit(
  draft: Pick<Draft, "aspect" | "crops">,
  photo: Pick<PickedPhoto, "key" | "width" | "height" | "gif">,
  ratio: number,
): "cover" | "contain" {
  return photoFit(draft.aspect, photo, ratio, draft.crops[photo.key]);
}

/** Where a whole photo of `width` × `height` sits in a box of `ratio` (contain), in percent. */
export function wholeBoxStyle(
  width: number,
  height: number,
  ratio: number,
): { left: string; top: string; width: string; height: string } {
  const pct = (n: number) => `${Number((n * 100).toFixed(4))}%`;
  const at = wholeIn(width > 0 && height > 0 ? width / height : ratio, ratio);
  return { left: pct(at.x), top: pct(at.y), width: pct(at.w), height: pct(at.h) };
}

/**
 * A photo's crop: the creator's own from Adjust, else centred at `ratio` (R), or at an aspect's
 * own ratio for the photo.
 */
export function photoCrop(
  photo: Pick<PickedPhoto, "key" | "width" | "height">,
  ratio: Aspect | number,
  crops: Record<string, CropRect>,
): CropRect {
  const r = typeof ratio === "number" ? ratio : aspectRatio(ratio, photo.width, photo.height);
  return crops[photo.key] ?? centerCrop(photo.width, photo.height, r);
}

/**
 * The part of a crop a box of `boxRatio` shows: the crop itself when the shapes match, else its
 * centre cut to the box (a carousel keeps the first photo's shape and fills it, as the feed does).
 */
export function visibleRect(crop: CropRect, boxRatio: number): CropRect {
  if (crop.w <= 0 || crop.h <= 0 || boxRatio <= 0) return crop;
  const r = crop.w / crop.h;
  if (Math.abs(r - boxRatio) / boxRatio < 0.001) return crop;
  if (r > boxRatio) {
    const w = crop.h * boxRatio;
    return { x: crop.x + (crop.w - w) / 2, y: crop.y, w, h: crop.h };
  }
  const h = crop.w / boxRatio;
  return { x: crop.x, y: crop.y + (crop.h - h) / 2, w: crop.w, h };
}

/** Where a whole image sits in a box so `rect` (source pixels) exactly fills it, in percent. */
export function imageBox(
  rect: CropRect,
  width: number,
  height: number,
): { left: string; top: string; width: string; height: string } {
  const pct = (n: number) => `${Number(n.toFixed(4))}%`;
  if (rect.w <= 0 || rect.h <= 0) return { left: "0%", top: "0%", width: "100%", height: "100%" };
  return {
    left: pct((-rect.x / rect.w) * 100),
    top: pct((-rect.y / rect.h) * 100),
    width: pct((width / rect.w) * 100),
    height: pct((height / rect.h) * 100),
  };
}

// ---- words that follow the draft ----

/** The photos in a draft (a carousel counts them). */
export function photoCount(draft: Pick<Draft, "media">): number {
  return draft.media.filter((m) => m.type === "photo").length;
}

/** The post as a noun: "reel", "video", "photo" or "4 photos". */
export function draftNoun(draft: Pick<Draft, "kind" | "media">): string {
  return kindNoun(draft.kind, photoCount(draft));
}

/**
 * The paid label the post will show (the Reels view, 1.4 item 9): brand work is a booked
 * partnership, the creator's own Brand deal shows their words, otherwise nothing.
 */
export function draftLabel(draft: Pick<Draft, "collab" | "paid">, now = new Date()): PaidLabel {
  if (draft.collab) {
    return {
      kind: "booked",
      brand: {
        username: draft.collab.brandUsername ?? null,
        name: draft.collab.brandName,
        handle: null,
      },
      since: now.toISOString(),
    };
  }
  const brand = draft.paid.on ? draft.paid.brand.trim() : "";
  return brand ? { kind: "deal", brand } : null;
}

/** The app bar title (S5 item 1). */
export function titleText(draft: Pick<Draft, "kind" | "media" | "collab">): string {
  if (draft.collab) return collabTitle(draft.collab, draft.kind);
  if (draft.kind === "Reel") return t("title.reel");
  if (draft.kind === "Video") return t("title.video");
  const n = photoCount(draft);
  return n > 1 ? t("title.photos", { n }) : t("title.photo");
}

/** The title button's spoken label: "Post type: Reel. Change". */
export function titleA11y(kind: PostKind): string {
  return t("title.a11y", { type: kindLabel(kind) });
}

/** The Post button (S5 item 9): the type in its label, "Deliver to {brand}" for a booking. */
export function postLabel(draft: Pick<Draft, "kind" | "media" | "collab">): string {
  if (draft.collab) return collabPostLabel(draft.collab);
  if (draft.kind === "Reel") return t("post.reel");
  if (draft.kind === "Video") return t("post.video");
  const n = photoCount(draft);
  return n > 1 ? t("post.photos", { n }) : t("post.photo");
}

/**
 * What is saved while a fresh pick is read (no composer yet): the seed with the caption and
 * settings typed meanwhile, or null when nothing was typed. Back from reading drops this composer,
 * so the edits are kept like the composer's own (saveDraftFields) and the next composer restores
 * them (S5-k): Back never silently discards work.
 */
export function readingEdits(seed: Draft | null, buffer: Partial<Draft>): Draft | null {
  if (!seed || Object.keys(buffer).length === 0) return null;
  return { ...seed, ...buffer };
}

/** What was typed while a fresh pick was read, and the pick it was typed for. */
export type TypedWhileReading = { files: readonly File[] | null; patch: Partial<Draft> };

const NOTHING_TYPED: Partial<Draft> = Object.freeze({});

/**
 * The edits waiting for the pick being read now: none when it is another pick, or none is read (a
 * read that ended without INSPECTED, after Back, never leaks into the next one).
 */
export function editsFor(typed: TypedWhileReading, files: readonly File[] | null): Partial<Draft> {
  return files && typed.files === files ? typed.patch : NOTHING_TYPED;
}

/** The kind while the pick is read: a video opens as a Video on Home (stored Reel), at any length. */
export function readingKind(files: readonly Pick<File, "type">[]): PostKind {
  return files.some((f) => f.type.startsWith("video/")) ? "Reel" : "Photo";
}

/** The title while the pick is read (after a 150 ms skeleton), from the file types. */
export function readingTitle(
  files: readonly Pick<File, "type">[],
  collab: Draft["collab"],
): string {
  const kind = readingKind(files);
  if (collab) return collabTitle(collab, kind);
  if (kind === "Reel") return t("title.reel");
  const n = Math.min(files.length, MAX_PHOTOS);
  return n > 1 ? t("title.photos", { n }) : t("title.photo");
}

/** The Post label while the pick is read, so it agrees with readingTitle. */
export function readingPostLabel(
  files: readonly Pick<File, "type">[],
  collab: Draft["collab"],
): string {
  if (collab) return collabPostLabel(collab);
  if (readingKind(files) === "Reel") return t("post.reel");
  const n = Math.min(files.length, MAX_PHOTOS);
  return n > 1 ? t("post.photos", { n }) : t("post.photo");
}

// ---- the caption (S5 item 6) ----

export const CAPTION_MAX = MAX_CAPTION_LENGTH;
/** The counter shows from here, turns amber from WARN and red at the limit. */
export const COUNTER_FROM = 1800;
export const COUNTER_WARN = 1950;

export type CounterTone = "hidden" | "muted" | "warn" | "max";

/** How the caption counter shows at this length (UTF-16 units, as maxLength counts). */
export function counterTone(length: number): CounterTone {
  if (length >= CAPTION_MAX) return "max";
  if (length >= COUNTER_WARN) return "warn";
  if (length >= COUNTER_FROM) return "muted";
  return "hidden";
}

/** The caption cut to the limit without splitting an emoji's surrogate pair. */
export function capCaption(text: string, max = CAPTION_MAX): string {
  if (text.length <= max) return text;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out;
}

/**
 * Inserts "@" or "#" at the caret (the keyboard's accessory buttons), with a space before it when
 * it would otherwise join the word before. Null when the caption is full.
 */
export function insertAtCaret(
  text: string,
  start: number,
  end: number,
  char: "@" | "#",
  max = CAPTION_MAX,
): { text: string; caret: number } | null {
  const a = Math.max(0, Math.min(start, text.length));
  const b = Math.max(a, Math.min(end, text.length));
  const before = text.slice(0, a);
  const insert = before && !/\s$/.test(before) ? ` ${char}` : char;
  const next = before + insert + text.slice(b);
  if (next.length > max) return null;
  return { text: next, caret: a + insert.length };
}

/** The caption split for the mirror behind the textarea: #tags and @handles are coloured. */
export function captionTokens(text: string): Array<{ text: string; tag: boolean }> {
  const out: Array<{ text: string; tag: boolean }> = [];
  const re = /(^|[^\p{L}\p{N}_])([#@][\p{L}\p{N}_]+)/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const start = (m.index ?? 0) + m[1].length;
    if (start > last) out.push({ text: text.slice(last, start), tag: false });
    out.push({ text: m[2], tag: true });
    last = start + m[2].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), tag: false });
  return out;
}

// ---- the keyboard (S5-b) ----

/** The keyboard counts as open past this many CSS px. */
export const KEYBOARD_MIN_PX = 150;

/**
 * Whether the soft keyboard is open: the visual viewport is more than 150 px shorter than the
 * layout viewport (Chrome overlays it), or the layout viewport itself shrank by that much since the
 * composer opened (interactive-widget=resizes-content took effect, day-1 check D6).
 */
export function keyboardOpen(m: {
  layoutHeight: number;
  visualHeight: number;
  /** The tallest layout viewport seen while the composer is open. */
  baseLayoutHeight: number;
}): boolean {
  return (
    m.layoutHeight - m.visualHeight > KEYBOARD_MIN_PX ||
    m.baseLayoutHeight - m.layoutHeight > KEYBOARD_MIN_PX
  );
}

// ---- problems on a Post tap (S5-d) ----

/** What a problem points at in the composer, and what is said about it. */
export type ProblemView = {
  /** The element scrolled to, shaken and (for a field) focused. */
  target: "caption" | "brand" | "location" | "brief" | "post";
  /** Read out (aria-live, assertive) and shown by the field. */
  message: string;
  /** Focus moves to the field. */
  focus: boolean;
  /** Waiting for media is not an error: no shake, no error haptic. */
  error: boolean;
};

/** How the composer shows a problem the Post tap found. */
export function problemView(problem: Problem, draft: Pick<Draft, "collab">): ProblemView {
  switch (problem.code) {
    case "captionLink":
      return {
        target: "caption",
        message: t("caption.linkError", { match: problem.match }),
        focus: true,
        error: true,
      };
    case "paidBrand":
      return { target: "brand", message: t("paid.missing"), focus: true, error: true };
    case "fieldLink":
      return { target: problem.field, message: t("field.linkError"), focus: true, error: true };
    case "unfunded":
      return {
        target: "brief",
        message: draft.collab ? collabUnfunded(draft.collab) : "",
        focus: false,
        error: true,
      };
    case "preparing":
      return { target: "post", message: t("post.preparing"), focus: false, error: false };
  }
}

/** A problem is scrolled to this far below the top of the screen (S5-d). */
export const PROBLEM_TOP_PX = 96;
/** The caption is scrolled to this far below the top when it gains focus (S5 item 6). */
export const CAPTION_TOP_PX = 64;

// ---- the carousel strip (S5 item 5) ----

/** A thumbnail is 64 wide with an 8 gap: one slot. */
export const STRIP_SLOT_PX = 72;

/**
 * A strip thumbnail's height: the post's shape R across 64 px, kept between 34 and 80 (4:5 is
 * 64×80), so every thumbnail shows the frame that will post (create-v3 1.4 item 7).
 */
export function stripThumbHeight(ratio: number): number {
  if (!FEED_FRAMES || !(ratio > 0)) return 80;
  return Math.max(34, Math.min(80, Math.round(64 / ratio)));
}

/** `list` with the item at `from` moved to `to`. */
/**
 * The Crop tab's photo switcher, a radio group (create-v3 5.3): where an arrow, Home or End moves
 * the choice from `at`, past GIFs (they can't be framed), wrapping round. Null for any other key.
 */
export function slideKeyStep(gifs: readonly boolean[], at: number, key: string): number | null {
  const n = gifs.length;
  const ok = (i: number) => !gifs[i];
  if (key === "Home" || key === "End") {
    const order = [...gifs.keys()];
    const found = (key === "Home" ? order : order.reverse()).find(ok);
    return found ?? null;
  }
  const step =
    key === "ArrowRight" || key === "ArrowDown"
      ? 1
      : key === "ArrowLeft" || key === "ArrowUp"
        ? -1
        : 0;
  if (!step || n === 0) return null;
  for (let k = 1; k <= n; k++) {
    const i = (((at + step * k) % n) + n) % n;
    if (ok(i)) return i;
  }
  return null;
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item);
  return out;
}

/** Where a lifted thumbnail would land after a drag of `dx` px. */
export function reorderTarget(from: number, dx: number, count: number, slot = STRIP_SLOT_PX) {
  return Math.max(0, Math.min(count - 1, from + Math.round(dx / slot)));
}

/** How far a neighbour shifts while a thumbnail is dragged from `from` towards `to`. */
export function neighbourShift(index: number, from: number, to: number, slot = STRIP_SLOT_PX) {
  if (from < to && index > from && index <= to) return -slot;
  if (from > to && index < from && index >= to) return slot;
  return 0;
}

// ---- Adjust (S7) ----

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;
/** The a11y buttons move the frame by 5% and zoom by 0.25×. */
export const NUDGE = 0.05;
export const ZOOM_STEP = 0.25;

/** The crop window: the largest box of `ratio` inside the canvas, `inset` px in from each edge. */
export function fitWindow(
  canvasW: number,
  canvasH: number,
  ratio: number,
  inset = 24,
): { w: number; h: number } {
  const aw = Math.max(1, canvasW - inset * 2);
  const ah = Math.max(1, canvasH - inset * 2);
  return aw / ah > ratio ? { w: ah * ratio, h: ah } : { w: aw, h: aw / ratio };
}

/** The zoom a crop stands for: 1 is the largest crop of its shape, 3 a third of it. */
export function cropZoom(crop: CropRect, width: number, height: number, ratio: number): number {
  const base = centerCrop(width, height, ratio);
  return crop.w > 0 ? base.w / crop.w : 1;
}

/**
 * The crop at `zoom` (kept within 1× to 3×), keeping the point at `focus` (0 to 1 across the crop)
 * where it is on screen, then kept inside the photo.
 */
export function zoomCrop(
  crop: CropRect,
  width: number,
  height: number,
  ratio: number,
  zoom: number,
  focus: { x: number; y: number } = { x: 0.5, y: 0.5 },
): CropRect {
  const base = centerCrop(width, height, ratio);
  const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
  const w = base.w / z;
  const h = base.h / z;
  const px = crop.x + crop.w * focus.x;
  const py = crop.y + crop.h * focus.y;
  return clampCropFloat({ x: px - w * focus.x, y: py - h * focus.y, w, h }, width, height);
}

/** The crop moved by (dx, dy) source pixels, kept inside the photo. */
export function panCrop(
  crop: CropRect,
  width: number,
  height: number,
  dx: number,
  dy: number,
): CropRect {
  return clampCropFloat({ ...crop, x: crop.x + dx, y: crop.y + dy }, width, height);
}

/** Keeps a crop inside the photo without rounding (rounded once, when it is saved). */
function clampCropFloat(c: CropRect, width: number, height: number): CropRect {
  const w = Math.min(c.w, width);
  const h = Math.min(c.h, height);
  return {
    x: Math.max(0, Math.min(c.x, width - w)),
    y: Math.max(0, Math.min(c.y, height - h)),
    w,
    h,
  };
}

/** A crop as saved in the draft: whole pixels, inside the photo. */
export function savedCrop(c: CropRect, width: number, height: number): CropRect {
  return clampCrop(c, width, height);
}

// ---- the cover filmstrip (S8) ----

/** The time under a point `x` px along a strip `width` px wide. */
export function timeAt(x: number, width: number, duration: number): number {
  if (width <= 0 || duration <= 0) return 0;
  return Math.max(0, Math.min(duration, (x / width) * duration));
}

/** Where the selector's centre sits for time `t`, in px along the strip. */
export function positionOf(t: number, width: number, duration: number): number {
  if (duration <= 0) return 0;
  return Math.max(0, Math.min(width, (t / duration) * width));
}

/** The cover time after a key on the slider: one frame of N for arrows, the ends for Home/End. */
export function coverKeyStep(
  key: string,
  t: number,
  duration: number,
  frames: number,
): number | null {
  const step = duration / Math.max(1, frames);
  const clamp = (v: number) => Math.max(0, Math.min(duration, v));
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
    case "PageUp":
      return clamp(t + step);
    case "ArrowLeft":
    case "ArrowDown":
    case "PageDown":
      return clamp(t - step);
    case "Home":
      return 0;
    case "End":
      return duration;
    default:
      return null;
  }
}

// ---- dismissing by swipe (S9) ----

/** A swipe down closes the full preview past 120 px, or faster than 0.5 px/ms. */
export const SWIPE_CLOSE_PX = 120;
export const SWIPE_CLOSE_SPEED = 0.5;

export function swipeCloses(dy: number, msElapsed: number): boolean {
  if (dy <= 0) return false;
  return dy > SWIPE_CLOSE_PX || (msElapsed > 0 && dy / msElapsed > SWIPE_CLOSE_SPEED);
}

// ---- location (S5 item 7) ----

/** The towns offered as chips after the creator's own city. */
export const LOCATION_TOWNS = ["Nairobi", "Mombasa", "Kisumu", "Nakuru", "Eldoret"] as const;

/** The location chips: the profile's city first, then the towns, each once. */
export function locationChoices(city: string | null | undefined): string[] {
  const own = city?.trim();
  const out = own ? [own] : [];
  for (const town of LOCATION_TOWNS) {
    if (!out.some((c) => c.toLowerCase() === town.toLowerCase())) out.push(town);
  }
  return out;
}

// ---- the handoff (S12) ----

/**
 * Where the post flies after Post: on home near the top, the page scrolls up and the posting row is
 * the target; anywhere else, and from Collabs, the floating pill.
 */
export function handoffTarget(input: {
  pathname: string;
  from: "launcher" | "collab";
  scrollY: number;
  innerHeight: number;
}): { prefer: "row" | "pill"; scrollTop: boolean } {
  const home = input.pathname === "/" && input.from === "launcher";
  if (home && input.scrollY < 1.5 * input.innerHeight) return { prefer: "row", scrollTop: true };
  return { prefer: "pill", scrollTop: false };
}

// One frame rule per kind (create-v3 spec section 1): the boxes every surface takes from
// src/lib/media/frames.ts, for every kind against the shapes phones make, and the sizes in 1.3.
// Since the owner's report of 30 Oct 2026, nothing is cut unless the creator chooses to crop: the
// whole-photo rules (photoFit, wholeBox, wholeIn, viewFit) and a Reel's whole stage. Since 1 Nov
// 2026 (the owner, after #39 in production: "an Instagram like height for photos ... No content
// should be cropped out") every Home card, photo, carousel or video, is its media's own shape kept
// within 4:5 to 1.91:1 with the media drawn whole in it on a plain black matte.
import { describe, expect, it } from "vitest";
import {
  DETAIL_MIN,
  HOME_MAX,
  HOME_MIN,
  VIDEO_STAGE_MAX,
  VIDEO_STAGE_MIN,
  centerCrop,
  coverSize,
  detailFrame,
  detailSize,
  differs,
  draftPhotoRatio,
  firstPaintRatio,
  HOME_FULL_AFTER_SECONDS,
  homeFullChip,
  gifSetsShape,
  homeCardLayout,
  homeCardSize,
  homeFrame,
  homeMatte,
  clampHome,
  photoFit,
  PHOTO_MATTE,
  postRatio,
  ratioName,
  REEL_DOCK_H,
  REEL_INFO,
  REEL_TOP_BAR,
  REEL_WIDE,
  reelLayout,
  reelPlace,
  refitCrop,
  stageFrame,
  stageSize,
  tileFrame,
  tileSize,
  videosBand,
  viewFit,
  loadingFit,
  wholeBox,
  wholeIn,
} from "../../src/lib/media/frames";
import { clampFeedRatio, MAX_RATIO, MIN_RATIO } from "../../src/lib/media/feedRatio";
import { draft, photo, video } from "../create/fixtures";

/** The shapes the table is checked against: [name, width, height]. */
const SHAPES: Array<[string, number, number]> = [
  ["9:20", 1080, 2400],
  ["9:16", 1080, 1920],
  ["3:4", 3024, 4032],
  ["4:5", 1080, 1350],
  ["1:1", 1080, 1080],
  ["3:2", 3000, 2000],
  ["16:9", 1920, 1080],
  ["1.91", 1910, 1000],
  ["2.39", 2390, 1000],
];

const r1 = (n: number) => Math.round(n * 10) / 10;
const size = (s: { w: number; h: number }) => [r1(s.w), r1(s.h)];

/** Every shape class the owner's rule names, as [name, width, height]. */
const HOME_SHAPES: Array<[string, number, number]> = [
  ["9:20", 1080, 2400],
  ["9:19.5", 900, 1950],
  ["9:16", 1080, 1920],
  ["3:4", 3024, 4032],
  ["4:5", 1080, 1350],
  ["1:1", 1080, 1080],
  ["3:2", 3000, 2000],
  ["16:9", 1920, 1080],
  ["1.91", 1910, 1000],
  ["2.39", 2390, 1000],
  ["4:1", 4000, 1000],
];

describe("Home's rule (owner, 1 Nov 2026, after #39 in production)", () => {
  it("is Instagram's 4:5 to 1.91:1, the same for photos and videos, on a plain black matte", () => {
    expect(HOME_MIN).toBe(4 / 5);
    expect(HOME_MAX).toBe(1.91);
    expect(PHOTO_MATTE).toBe("#000000");
    expect(clampHome(0.3)).toBe(0.8);
    expect(clampHome(0.467)).toBe(0.8);
    expect(clampHome(9 / 16)).toBe(0.8);
    expect(clampHome(0.75)).toBe(0.8);
    expect(clampHome(0.8)).toBe(0.8);
    expect(clampHome(1.5)).toBe(1.5);
    expect(clampHome(4)).toBe(1.91);
  });
});

describe("homeFrame: the Home card", () => {
  it("takes every kind's own shape within 4:5 to 1.91:1 and always draws it whole", () => {
    for (const kind of ["Photo", "Gif", "Write", "Reel"] as const) {
      for (const [name, w, h] of HOME_SHAPES) {
        const f = homeFrame(kind, w, h);
        const raw = w / h;
        expect(f.fit, `${kind} ${name}`).toBe("contain");
        expect(f.cropped, `${kind} ${name}`).toBe(false);
        expect(f.ratio, `${kind} ${name}`).toBeCloseTo(Math.min(HOME_MAX, Math.max(HOME_MIN, raw)));
        // The matte shows exactly when the media is taller than 4:5 or wider than 1.91:1.
        expect(homeMatte(raw, f.ratio), `${kind} ${name}`).toBe(
          raw < HOME_MIN * 0.99 || raw > HOME_MAX * 1.01,
        );
      }
    }
  });

  it("the owner's cases: a 9:19.5 carousel and a 9:16 video at 4:5, whole, with the matte", () => {
    // Kisha Dali's carousel (photo 1 decides the card) and the tall image post.
    expect(homeFrame("Photo", 900, 1950)).toEqual({ ratio: 0.8, fit: "contain", cropped: false });
    expect(homeMatte(900 / 1950, 0.8)).toBe(true);
    // Anita Safari's 9:16 Home video: no 4:5 window any more, the whole frame in the 4:5 card.
    expect(homeFrame("Reel", 1080, 1920)).toEqual({ ratio: 0.8, fit: "contain", cropped: false });
    expect(homeMatte(9 / 16, 0.8)).toBe(true);
    // In range: the card is the media's own shape, no matte.
    expect(homeFrame("Photo", 1080, 1350).ratio).toBe(0.8);
    expect(homeFrame("Reel", 1920, 1080).ratio).toBeCloseTo(16 / 9);
    expect(homeMatte(16 / 9, 16 / 9)).toBe(false);
    // A panorama: 1.91, black above and below.
    expect(homeFrame("Photo", 4000, 1000).ratio).toBe(1.91);
    expect(homeMatte(4, 1.91)).toBe(true);
  });

  it("never takes a Video", () => {
    expect(() => homeFrame("Video", 1920, 1080)).toThrow();
  });

  it("uses 4:5 for an unknown size, with no matte yet", () => {
    for (const [w, h] of [
      [0, 0],
      [Number.NaN, 100],
      [100, 0],
    ]) {
      expect(homeFrame("Photo", w, h)).toEqual({ ratio: 0.8, fit: "contain", cropped: false });
      expect(homeFrame("Reel", w, h)).toEqual({ ratio: 0.8, fit: "contain", cropped: false });
    }
    expect(homeMatte(null, 0.8)).toBe(false);
    expect(homeMatte(Number.NaN, 0.8)).toBe(false);
    expect(homeMatte(0.5, null)).toBe(false);
  });
});

describe("homeCardLayout: nothing on Home is ever cut", () => {
  // [shape, raw, 360 px: card w×h, media w×h; 412 px: card, media], rounded to 0.1 px.
  type Row = [string, number, [number, number, number, number], [number, number, number, number]];
  const TABLE: Row[] = [
    ["9:20", 9 / 20, [360, 450, 202.5, 450], [412, 515, 231.8, 515]],
    ["9:19.5", 9 / 19.5, [360, 450, 207.7, 450], [412, 515, 237.7, 515]],
    ["9:16", 9 / 16, [360, 450, 253.1, 450], [412, 515, 289.7, 515]],
    ["3:4", 3 / 4, [360, 450, 337.5, 450], [412, 515, 386.3, 515]],
    ["4:5", 4 / 5, [360, 450, 360, 450], [412, 515, 412, 515]],
    ["1:1", 1, [360, 360, 360, 360], [412, 412, 412, 412]],
    ["16:9", 16 / 9, [360, 202.5, 360, 202.5], [412, 231.8, 412, 231.8]],
    ["1.91", 1.91, [360, 188.5, 360, 188.5], [412, 215.7, 412, 215.7]],
    ["4:1", 4, [360, 188.5, 360, 90], [412, 215.7, 412, 103]],
  ];

  it("lays out every shape class on both phones as the table says", () => {
    for (const [name, raw, small, big] of TABLE) {
      for (const [vw, [cw, ch, mw, mh]] of [
        [360, small],
        [412, big],
      ] as Array<[number, [number, number, number, number]]>) {
        const l = homeCardLayout(raw, vw);
        expect([r1(l.card.w), r1(l.card.h), r1(l.media.w), r1(l.media.h)], `${name} ${vw}`).toEqual(
          [cw, ch, mw, mh],
        );
      }
    }
  });

  it("draws the whole media inside the card at its own shape, never taller than 4:5 of the width", () => {
    for (const [name, w, h] of HOME_SHAPES) {
      const raw = w / h;
      for (const vw of [360, 390, 412, 480, 1280]) {
        const l = homeCardLayout(raw, vw);
        const at = `${name} ${vw}`;
        expect(l.card.w, at).toBe(Math.min(vw, 480));
        expect(l.card.h, at).toBeLessThanOrEqual(l.card.w * 1.25 + 1e-9);
        // Whole: the media keeps its own shape and lies inside the card, centred.
        expect(l.media.w / l.media.h, at).toBeCloseTo(raw, 6);
        expect(l.media.x, at).toBeGreaterThanOrEqual(-1e-9);
        expect(l.media.y, at).toBeGreaterThanOrEqual(-1e-9);
        expect(l.media.x + l.media.w, at).toBeLessThanOrEqual(l.card.w + 1e-9);
        expect(l.media.y + l.media.h, at).toBeLessThanOrEqual(l.card.h + 1e-9);
        // And as large as the card lets it be: it fills the card one way.
        expect(
          Math.abs(l.media.w - l.card.w) < 1e-6 || Math.abs(l.media.h - l.card.h) < 1e-6,
          at,
        ).toBe(true);
        expect(l.matte, at).toBe(differs(raw, l.card.w / l.card.h));
      }
    }
  });

  it("leaves room for the header and the actions on a 360 × 740 phone (owner's screenshots)", () => {
    // The app bar (76 px), a card's header (56) and action row (48) and the dock (65) leave the
    // media 495 px: every card fits, the tallest being 450.
    for (const [, w, h] of HOME_SHAPES) {
      expect(homeCardLayout(w / h, 360).card.h).toBeLessThanOrEqual(740 - 76 - 56 - 48 - 65);
    }
  });
});

describe("the Full chip on a Home video", () => {
  it("shows when Home shows the video smaller than its shape, or when it is longer than a minute", () => {
    expect(HOME_FULL_AFTER_SECONDS).toBe(60);
    // Taller than 4:5 (a 9:16 phone video whole in its 4:5 card) or wider than 1.91: at any length.
    expect(homeFullChip(9 / 16, 12)).toBe(true);
    expect(homeFullChip(9 / 20, 12)).toBe(true);
    expect(homeFullChip(2.39, 12)).toBe(true);
    // The card is its own shape and it is short: no chip.
    expect(homeFullChip(0.8, 12)).toBe(false);
    expect(homeFullChip(1, 12)).toBe(false);
    expect(homeFullChip(16 / 9, 40)).toBe(false);
    expect(homeFullChip(16 / 9, 60)).toBe(false);
    // Long-form (2:14): the chip, so it is watched with controls.
    expect(homeFullChip(16 / 9, 134)).toBe(true);
    expect(homeFullChip(null, 134)).toBe(true);
    // Nothing known yet: no chip.
    expect(homeFullChip(null, null)).toBe(false);
    expect(homeFullChip(16 / 9, Number.NaN)).toBe(false);
  });
});

describe("detailFrame: the post sheet", () => {
  it("contains everything, larger than Home: photos and a Reel 9:16 to 1.91, a Video 9:16 to 16:9", () => {
    for (const [name, w, h] of SHAPES) {
      const raw = w / h;
      const c = (lo: number, hi: number) => Math.min(hi, Math.max(lo, raw));
      expect(detailFrame("Photo", w, h).ratio, name).toBeCloseTo(c(DETAIL_MIN, HOME_MAX));
      expect(detailFrame("Gif", w, h).ratio, name).toBeCloseTo(c(DETAIL_MIN, HOME_MAX));
      expect(detailFrame("Reel", w, h).ratio, name).toBeCloseTo(c(DETAIL_MIN, HOME_MAX));
      expect(detailFrame("Video", w, h).ratio, name).toBeCloseTo(c(DETAIL_MIN, 16 / 9));
      for (const k of ["Photo", "Reel", "Video"] as const) {
        expect(detailFrame(k, w, h).fit).toBe("contain");
      }
    }
  });

  it("shows a 9:16 Reel whole", () => {
    expect(detailFrame("Reel", 1080, 1920)).toEqual({
      ratio: 9 / 16,
      fit: "contain",
      cropped: false,
    });
  });

  it("falls back to 4:5 (Photo, Reel) and 16:9 (Video)", () => {
    expect(detailFrame("Photo", 0, 0).ratio).toBe(0.8);
    expect(detailFrame("Reel", 0, 0).ratio).toBe(0.8);
    expect(detailFrame("Video", 0, 0).ratio).toBeCloseTo(16 / 9);
  });
});

describe("stageFrame: the composer's stage", () => {
  it("shows a Home video (stored Reel) whole in its Home card (owner, 1 Nov 2026)", () => {
    for (const [name, w, h] of HOME_SHAPES) {
      const f = stageFrame(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(f, name).toEqual(homeFrame("Reel", w, h));
      expect(f.fit, name).toBe("contain");
      expect(f.cropped, name).toBe(false);
    }
    // The owner's tall video: the stage is the 4:5 card with the whole 9:16 frame in it.
    const tall = stageFrame(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] }));
    expect(tall.ratio).toBe(0.8);
    expect(homeMatte(9 / 16, tall.ratio)).toBe(true);
  });

  it("shows a Video whole from 9:20 to 16:9", () => {
    for (const [name, w, h] of SHAPES) {
      const f = stageFrame(draft({ kind: "Video", media: [video({ width: w, height: h })] }));
      expect(f.fit, name).toBe("contain");
      expect(f.ratio, name).toBeCloseTo(
        Math.min(VIDEO_STAGE_MAX, Math.max(VIDEO_STAGE_MIN, w / h)),
      );
    }
    // A 9:20 screen recording fills its stage with no bars.
    const rec = stageFrame(draft({ kind: "Video", media: [video({ width: 1080, height: 2400 })] }));
    expect(rec.ratio).toBeCloseTo(0.45);
    expect(rec.cropped).toBe(false);
  });

  it("uses 4:5 for a Reel and 16:9 for a Video of unknown size", () => {
    const unknown = video({ width: 0, height: 0, previewable: false });
    expect(stageFrame(draft({ kind: "Reel", media: [unknown] })).ratio).toBe(0.8);
    expect(stageFrame(draft({ kind: "Video", media: [unknown] })).ratio).toBeCloseTo(16 / 9);
    expect(stageFrame(draft({ kind: "Video", media: [unknown] })).cropped).toBe(false);
  });

  it("frames photos at R, from photo 1", () => {
    const wide = photo({ width: 3000, height: 2000 });
    const tall = photo({ width: 1080, height: 1920 });
    expect(stageFrame(draft({ media: [wide, tall], aspect: "original" })).ratio).toBeCloseTo(1.5);
    expect(stageFrame(draft({ media: [tall, wide], aspect: "original" })).ratio).toBe(0.8);
    expect(stageFrame(draft({ media: [wide, tall], aspect: "1:1" })).ratio).toBe(1);
    expect(stageFrame(draft({ media: [] })).ratio).toBe(0.8);
  });
});

describe("postRatio: one shape for every photo", () => {
  it("is 4:5, 1:1, or photo 1's shape within Home's 4:5 to 1.91:1 at Original", () => {
    expect(postRatio("4:5", { width: 3000, height: 2000 })).toBe(0.8);
    expect(postRatio("1:1", { width: 3000, height: 2000 })).toBe(1);
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    // A 3:4, 9:16 or taller phone photo at Original is baked whole into a 4:5 file, the card's shape.
    expect(postRatio("original", { width: 3024, height: 4032 })).toBe(0.8);
    expect(postRatio("original", { width: 1080, height: 1920 })).toBe(0.8);
    expect(postRatio("original", { width: 900, height: 1950 })).toBe(0.8);
    expect(postRatio("original", { width: 1000, height: 3000 })).toBe(0.8);
    expect(postRatio("original", { width: 3000, height: 1000 })).toBe(1.91);
    expect(postRatio("original", { width: 0, height: 0 })).toBe(0.8);
    expect(postRatio("original", null)).toBe(0.8);
  });

  it("follows photo 1 after rotation (its size is after rotation)", () => {
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    expect(postRatio("original", { width: 2000, height: 3000 })).toBe(0.8);
    expect(postRatio("original", { width: 2400, height: 3000 })).toBeCloseTo(0.8);
  });

  it("keeps a GIF's own shape: it posts uncut", () => {
    expect(postRatio("4:5", { width: 500, height: 250, gif: true })).toBe(1.91);
    expect(postRatio("1:1", { width: 400, height: 400, gif: true })).toBe(1);
  });

  it("says when a GIF first sets the shape, so the composer doesn't offer one it won't apply", () => {
    const gif = photo({ key: "g", width: 400, height: 400, gif: true });
    const wide = photo({ key: "w", width: 3000, height: 2000 });
    expect(gifSetsShape(draft({ media: [gif] }))).toBe(true);
    expect(gifSetsShape(draft({ media: [gif, wide] }))).toBe(true);
    expect(gifSetsShape(draft({ media: [wide, gif] }))).toBe(false);
    expect(gifSetsShape(draft({ media: [photo({ gif: true, width: 0, height: 0 })] }))).toBe(false);
    expect(gifSetsShape(draft({ media: [] }))).toBe(false);
  });

  it("is the same for every photo of a draft", () => {
    const d = draft({
      media: [photo({ width: 3000, height: 2000 }), photo({ width: 1080, height: 1920 })],
      aspect: "original",
    });
    expect(draftPhotoRatio(d)).toBeCloseTo(1.5);
  });
});

describe("photoFit: nothing is cut unless the creator crops (owner, 30 Oct)", () => {
  const wide = { width: 3000, height: 2000 };
  const wide169 = { width: 1920, height: 1080 };
  const phone = { width: 1080, height: 1920 };
  const square = { width: 2000, height: 2000 };
  const crop = { x: 0, y: 0, w: 1500, h: 1000 };

  it("shows a photo of another shape whole at Original, with no crop of the creator's", () => {
    // The owner's carousel: photo 1 is 3:2 (R 1.5); a 16:9, a 9:16 and a square sit inside it.
    expect(photoFit("original", wide169, 1.5)).toBe("contain");
    expect(photoFit("original", phone, 1.5)).toBe("contain");
    expect(photoFit("original", square, 1.5)).toBe("contain");
    // A single 9:16 phone photo, or a panorama, past Home's limits: whole inside the clamped R.
    expect(photoFit("original", phone, 0.8)).toBe("contain");
    expect(photoFit("original", { width: 6000, height: 1500 }, 1.91)).toBe("contain");
  });

  it("fills R when the photo is already R's shape (within 1 %)", () => {
    expect(photoFit("original", wide, 1.5)).toBe("cover");
    expect(photoFit("original", { width: 3000, height: 2010 }, 1.5)).toBe("cover");
    expect(photoFit("original", { width: 3000, height: 2040 }, 1.5)).toBe("contain");
  });

  it("4:5 and 1:1 are explicit choices that crop; a creator's own crop fills R", () => {
    expect(photoFit("4:5", wide, 0.8)).toBe("cover");
    expect(photoFit("1:1", wide, 1)).toBe("cover");
    expect(photoFit("original", phone, 1.5, crop)).toBe("cover");
    expect(photoFit("original", phone, 1.5, null)).toBe("contain");
  });

  it("never cuts a GIF (it posts as it is): whole at any aspect when its shape isn't R", () => {
    expect(photoFit("4:5", { ...square, gif: true }, 0.8)).toBe("contain");
    expect(photoFit("original", { ...square, gif: true }, 1.5, crop)).toBe("contain");
    expect(photoFit("1:1", { ...square, gif: true }, 1)).toBe("cover");
  });

  it("an unknown size fills, as before", () => {
    expect(photoFit("original", { width: 0, height: 0 }, 0.8)).toBe("cover");
  });
});

describe("wholeBox and wholeIn", () => {
  it("grows a photo on one side to R's shape, so it fills the box one way", () => {
    expect(wholeBox(3000, 2000, 0.8)).toEqual({ w: 3000, h: 3750 });
    expect(wholeBox(1080, 1920, 0.8)).toEqual({ w: 1536, h: 1920 });
    expect(wholeBox(6000, 1500, 1.91).w).toBe(6000);
    expect(wholeBox(6000, 1500, 1.91).h).toBeCloseTo(3141.36, 1);
    expect(wholeBox(2000, 3000, 1.5)).toEqual({ w: 4500, h: 3000 });
  });

  it("places media whole and centred in a box, as fractions", () => {
    expect(wholeIn(1.5, 0.8)).toEqual({ x: 0, y: (1 - 0.8 / 1.5) / 2, w: 1, h: 0.8 / 1.5 });
    const tall = wholeIn(9 / 16, 1.5);
    expect(tall.h).toBe(1);
    expect(tall.w).toBeCloseTo(0.375);
    expect(tall.x).toBeCloseTo(0.3125);
    expect(wholeIn(1.5, 1.5)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("bakes a 9:16 phone photo whole into a 4:5 file: its own pixels, black beside them", () => {
    // Original at 4:5 R: 1080 × 1920 grows to 1536 × 1920; the long edge (1440) keeps every pixel
    // of the photo's height, as a 9:16 file would.
    const box = wholeBox(1080, 1920, postRatio("original", { width: 1080, height: 1920 }));
    expect(box).toEqual({ w: 1536, h: 1920 });
    const at = wholeIn(1080 / 1920, box.w / box.h);
    expect(at.h).toBe(1);
    expect(at.w * box.w).toBeCloseTo(1080);
  });
});

describe("viewFit: viewers never cut a photo (owner, 30 Oct)", () => {
  it("shows a file whole (contain) when it isn't within 1 % of its box", () => {
    // An older post's 9:16 photo in a 4:5 Home card, a 1:1 GIF slide in a 3:2 carousel.
    expect(viewFit(9 / 16, 0.8)).toBe("contain");
    expect(viewFit(1, 1.5)).toBe("contain");
    expect(viewFit(3, 1.91)).toBe("contain");
  });

  it("fills the box with a file baked to it, and before the file's size is known", () => {
    expect(viewFit(0.8, 0.8)).toBe("cover");
    expect(viewFit(1.505, 1.5)).toBe("cover");
    expect(viewFit(null, 0.8)).toBe("cover");
    expect(viewFit(1.5, null)).toBe("cover");
  });
});

describe("loadingFit: a Home photo that may still be streaming in is never drawn cut", () => {
  it("draws a photo whose shape isn't known yet whole", () => {
    // A carousel slide paints before its load event; until its header or load says its shape,
    // contain (a photo that fills its box looks the same either way).
    expect(loadingFit(undefined, 0.8)).toBe("contain");
    expect(loadingFit(null, 9 / 16)).toBe("contain");
    expect(loadingFit(0, 0.8)).toBe("contain");
    expect(loadingFit(Number.NaN, 0.8)).toBe("contain");
  });

  it("once the shape is known, fits it against the box drawn now, as viewFit", () => {
    // The owner's 0.467 photo in the 4:5 box its header gave the card: whole, black bars.
    const box = homeFrame("Photo", 224, 480).ratio;
    expect(box).toBe(0.8);
    expect(loadingFit(224 / 480, box)).toBe("contain");
    expect(loadingFit(0.8, 0.8)).toBe("cover");
    expect(loadingFit(1.505, 1.5)).toBe("cover");
    expect(loadingFit(4, 1.91)).toBe("contain");
  });
});

describe("first paint: a Home card's box before its media loads (reels-rename 5.3)", () => {
  it("takes the caller's ratio, then the stored size, then the header's, then 4:5", () => {
    const tall = { w: 1080, h: 2310 };
    const square = { w: 1000, h: 1000 };
    expect(firstPaintRatio("Photo", { initial: 1.5, stored: tall, header: square })).toBe(1.5);
    expect(firstPaintRatio("Photo", { stored: tall, header: square })).toBe(0.8);
    expect(firstPaintRatio("Photo", { stored: null, header: square })).toBe(1);
    expect(firstPaintRatio("Photo", { header: { w: 0, h: 0 } })).toBe(0.8);
    expect(firstPaintRatio("Photo", {})).toBe(0.8);
  });

  it("puts each source through Home's frame", () => {
    expect(firstPaintRatio("Photo", { header: { w: 900, h: 1950 } })).toBe(0.8);
    expect(firstPaintRatio("Reel", { header: { w: 1080, h: 1920 } })).toBe(0.8);
    // A video's poster read before its metadata: a square or wide video starts at its shape.
    expect(firstPaintRatio("Reel", { header: { w: 720, h: 720 } })).toBe(1);
    expect(firstPaintRatio("Reel", { header: { w: 1280, h: 720 } })).toBeCloseTo(16 / 9);
    expect(firstPaintRatio("Photo", { initial: 0.3 })).toBe(0.8);
    expect(firstPaintRatio("Photo", { initial: 5 })).toBe(1.91);
  });
});

describe("tileFrame and videosBand", () => {
  it("makes profile tiles 4:5 (GRID_45), cover", () => {
    expect(tileFrame()).toEqual({ ratio: 0.8, fit: "cover", cropped: false });
  });

  it("places a video on the Videos screen as section 1.1 says", () => {
    const band = (r: number, vw: number, vh: number) => {
      const b = videosBand(r, vw, vh);
      return [r1(b.top), r1(b.height)];
    };
    expect(band(16 / 9, 390, 844)).toEqual([312.3, 219.4]);
    expect(band(9 / 16, 390, 844)).toEqual([75.3, 693.3]);
    expect(band(9 / 20, 390, 844)).toEqual([0, 844]);
    expect(band(16 / 9, 360, 740)).toEqual([268.8, 202.5]);
    expect(band(16 / 9, 412, 915)).toEqual([341.6, 231.8]);
    expect(band(9 / 16, 360, 740)).toEqual([50, 640]);
    expect(band(9 / 16, 412, 915)).toEqual([91.3, 732.4]);
    expect(band(0, 390, 844)).toEqual([0, 844]);
  });
});

describe("reelLayout: the Reels tab (reels-rename 7.3)", () => {
  // [reel, r, 360×740 (stage 360×675), 412×915 (stage 412×850)], each [layout, w, h, black each
  // side or above and below], as the spec's table says.
  type Cell = [ReturnType<typeof reelLayout>["layout"], number, number];
  const TABLE: Array<[string, number, Cell, Cell]> = [
    ["9:20", 9 / 20, ["overlay", 304, 675], ["overlay", 383, 850]],
    ["9:16", 9 / 16, ["overlay", 360, 640], ["overlay", 412, 732]],
    ["3:4", 3 / 4, ["overlay", 360, 480], ["stacked", 412, 549]],
    ["4:5", 4 / 5, ["overlay", 360, 450], ["stacked", 412, 515]],
    ["1:1", 1, ["stacked", 360, 360], ["stacked", 412, 412]],
    ["16:9", 16 / 9, ["stacked", 360, 203], ["stacked", 412, 232]],
  ];
  const at = (r: number, vw: number, vh: number) => reelLayout({ r, vw, vh, dockH: REEL_DOCK_H });

  it("uses the dock, the top bar and the info budget the spec names", () => {
    expect([REEL_DOCK_H, REEL_TOP_BAR, REEL_INFO, REEL_WIDE]).toEqual([65, 72, 184, 1.2]);
    // The budget: creator row 40, 8, caption 40, 4, paid label 20, 8, actions 56, 8.
    expect(40 + 8 + 40 + 4 + 20 + 8 + 56 + 8).toBe(REEL_INFO);
  });

  it("lays out every row of the table on both phones", () => {
    for (const [name, r, small, big] of TABLE) {
      for (const [[vw, vh], [layout, w, h]] of [
        [[360, 740], small],
        [[412, 915], big],
      ] as Array<[[number, number], Cell]>) {
        const l = at(r, vw, vh);
        expect(l.stage, name).toEqual({ w: vw, h: vh - 65 });
        expect([l.layout, Math.round(l.media.w), Math.round(l.media.h)], `${name} ${vw}`).toEqual([
          layout,
          w,
          h,
        ]);
      }
    }
  });

  it("puts black where the spec says: beside a tall reel, above and below a 9:16 one", () => {
    expect(r1(at(9 / 20, 360, 740).media.x)).toBe(28.1);
    expect(r1(at(9 / 20, 412, 915).media.x)).toBe(14.8);
    expect(at(9 / 16, 360, 740).media).toMatchObject({ x: 0, y: 17.5 });
    expect(r1(at(9 / 16, 412, 915).media.y)).toBe(58.8);
    // Overlay media is centred in the stage; nothing reaches under the dock.
    for (const [, r] of TABLE) {
      for (const [vw, vh] of [
        [360, 740],
        [412, 915],
      ]) {
        const l = at(r, vw, vh);
        expect(l.media.y + l.media.h).toBeLessThanOrEqual(l.stage.h + 1e-9);
        expect(l.media.w).toBeLessThanOrEqual(l.stage.w + 1e-9);
      }
    }
  });

  it("centres a stacked reel and its info block together under the top bar", () => {
    const l = at(1, 360, 740);
    // 603 px under the bar; the group is 360 + 184 = 544 tall: 29.5 px above it and below it.
    expect(l.media.y).toBe(72 + (603 - 544) / 2);
    expect(at(16 / 9, 412, 915).media.y).toBeCloseTo(72 + (778 - 231.75 - 184) / 2, 6);
    // The drawn block's own height centres it when known.
    expect(reelPlace(1, { w: 360, h: 675 }, { infoHeight: 120 }).media.y).toBe(
      72 + (603 - 480) / 2,
    );
  });

  it("keeps a stacked block that grew (an opened caption) above the dock, the reel sliding under the bar", () => {
    // 1:1 on 360×740 with a 260 px block: 620 px of group in 603 px under the bar.
    const l = reelPlace(1, { w: 360, h: 675 }, { infoHeight: 260 });
    expect(l.layout).toBe("stacked");
    expect(l.media.y).toBe(675 - 620);
    expect(l.media.y + l.media.h + 260).toBe(675);
    // Never above the screen's top.
    expect(reelPlace(1, { w: 360, h: 675 }, { infoHeight: 400 }).media.y).toBe(0);
  });

  it("offers Full screen from 1.2 wide", () => {
    expect(at(1.19, 360, 740).wide).toBe(false);
    expect(at(1.2, 360, 740).wide).toBe(true);
    expect(at(16 / 9, 412, 915).wide).toBe(true);
    expect(at(1, 412, 915).wide).toBe(false);
  });

  it("follows the safe area, a column of at most 480 and an unknown shape at 9:16", () => {
    // A 48 px status bar above the top bar leaves 730 px: 4:5 (515 + 184) still stacks, 3:4 (549 +
    // 184) no longer does.
    expect(reelLayout({ r: 4 / 5, vw: 412, vh: 915, dockH: 65, topBar: 120 }).layout).toBe(
      "stacked",
    );
    expect(reelLayout({ r: 3 / 4, vw: 412, vh: 915, dockH: 65, topBar: 120 }).layout).toBe(
      "overlay",
    );
    const desk = reelLayout({ r: 16 / 9, vw: 1280, vh: 800, dockH: 65 });
    expect(desk.stage).toEqual({ w: 480, h: 735 });
    expect(desk.media.w).toBe(480);
    expect(reelLayout({ r: null, vw: 360, vh: 740, dockH: 65 })).toEqual(at(9 / 16, 360, 740));
    expect(reelLayout({ r: Number.NaN, vw: 360, vh: 740, dockH: 65 }).layout).toBe("overlay");
  });
});

describe("sizes (section 1.3)", () => {
  const screens: Array<[number, number]> = [
    [360, 740],
    [390, 844],
    [412, 915],
  ];
  const each = (f: (vw: number, vh: number) => number[]) => screens.map(([w, h]) => f(w, h));

  it("stage", () => {
    expect(each((w, h) => size(stageSize(0.8, w, h)))).toEqual([
      [328, 410],
      [358, 447.5],
      [380, 475],
    ]);
    expect(each((w, h) => size(stageSize(1, w, h)))).toEqual([
      [328, 328],
      [358, 358],
      [380, 380],
    ]);
    expect(each((w, h) => size(stageSize(1.91, w, h)))).toEqual([
      [328, 171.7],
      [358, 187.4],
      [380, 199],
    ]);
    expect(each((w, h) => size(stageSize(16 / 9, w, h)))).toEqual([
      [328, 184.5],
      [358, 201.4],
      [380, 213.8],
    ]);
    expect(each((w, h) => size(stageSize(9 / 16, w, h)))).toEqual([
      [233.1, 414.4],
      [265.9, 472.6],
      [288.2, 512.4],
    ]);
    expect(each((w, h) => size(stageSize(9 / 20, w, h)))).toEqual([
      [186.5, 414.4],
      [212.7, 472.6],
      [230.6, 512.4],
    ]);
  });

  it("a Home card at the owner's sizes (1 Nov 2026): full width, at most 4:5 tall", () => {
    const card = (r: number, w: number) =>
      size(homeCardSize(homeFrame("Photo", r * 1000, 1000).ratio, w));
    expect(card(9 / 16, 360)).toEqual([360, 450]);
    expect(card(9 / 16, 412)).toEqual([412, 515]);
    expect(card(0.8, 360)).toEqual([360, 450]);
    expect(card(0.8, 412)).toEqual([412, 515]);
    expect(card(16 / 9, 360)).toEqual([360, 202.5]);
    expect(card(16 / 9, 412)).toEqual([412, 231.8]);
    // The owner's 0.467: the card is 4:5 and the photo whole inside it, 76 px of black each side.
    expect(card(0.467, 360)).toEqual([360, 450]);
    const inBox = wholeIn(0.467, 0.8);
    expect(r1(inBox.w * 360)).toBe(210.2);
    expect(r1(((1 - inBox.w) / 2) * 360)).toBe(74.9);
    expect(r1(inBox.w * 412)).toBe(240.5);
    // A 4:1 panorama: 1.91, black above and below.
    expect(card(4, 360)).toEqual([360, 188.5]);
    expect(r1(wholeIn(4, 1.91).h * 188.5)).toBe(90);
  });

  it("Home card, profile tile, post sheet", () => {
    expect(each((w) => size(homeCardSize(0.8, w)))).toEqual([
      [360, 450],
      [390, 487.5],
      [412, 515],
    ]);
    expect(each((w) => size(homeCardSize(16 / 9, w)))).toEqual([
      [360, 202.5],
      [390, 219.4],
      [412, 231.8],
    ]);
    expect(each((w) => size(tileSize(w)))).toEqual([
      [118.7, 148.3],
      [128.7, 160.8],
      [136, 170],
    ]);
    expect(each((w, h) => size(detailSize(0.8, w, h)))).toEqual([
      [336, 420],
      [366, 457.5],
      [388, 485],
    ]);
    expect(each((w, h) => size(detailSize(9 / 16, w, h)))).toEqual([
      [299.7, 532.8],
      [341.8, 607.7],
      [370.6, 658.8],
    ]);
    expect(each((w, h) => size(detailSize(16 / 9, w, h)))).toEqual([
      [336, 189],
      [366, 205.9],
      [388, 218.3],
    ]);
  });

  it("cover box, never distorted", () => {
    expect(each((w, h) => size(coverSize(0.8, w, h)))).toEqual([
      [280, 350],
      [280, 350],
      [280, 350],
    ]);
    expect(each((w, h) => size(coverSize(9 / 16, w, h)))).toEqual([
      [208.1, 370],
      [236.3, 420],
      [236.3, 420],
    ]);
    expect(each((w, h) => size(coverSize(16 / 9, w, h)))).toEqual([
      [280, 157.5],
      [280, 157.5],
      [280, 157.5],
    ]);
  });
});

describe("refitCrop", () => {
  const W = 4000;
  const H = 3000;

  it("keeps the crop's centre and zoom at the new ratio", () => {
    // 2× zoom at 4:5, centred left of the middle.
    const base = centerCrop(W, H, 0.8);
    const crop = { x: 800, y: 700, w: base.w / 2, h: base.h / 2 };
    const out = refitCrop(crop, W, H, 0.8, 1.5);
    const newBase = centerCrop(W, H, 1.5);
    expect(out.w / out.h).toBeCloseTo(1.5, 2);
    expect(newBase.w / out.w).toBeCloseTo(2, 2);
    expect(out.x + out.w / 2).toBeCloseTo(crop.x + crop.w / 2, 0);
    expect(out.y + out.h / 2).toBeCloseTo(crop.y + crop.h / 2, 0);
  });

  it("stays inside the image", () => {
    const corner = { x: 0, y: 0, w: 1200, h: 1500 };
    for (const r of [0.8, 1, 1.5, 1.91]) {
      const out = refitCrop(corner, W, H, 0.8, r);
      expect(out.x).toBeGreaterThanOrEqual(0);
      expect(out.y).toBeGreaterThanOrEqual(0);
      expect(out.x + out.w).toBeLessThanOrEqual(W);
      expect(out.y + out.h).toBeLessThanOrEqual(H);
      expect(out.w / out.h).toBeCloseTo(r, 2);
    }
  });

  it("a whole-photo crop stays the largest at the new ratio", () => {
    const full = centerCrop(W, H, 0.8);
    expect(refitCrop(full, W, H, 0.8, 1)).toEqual(centerCrop(W, H, 1));
  });
});

describe("cropped at 1 %, and ratio names", () => {
  it("counts shapes within 1 % as the same", () => {
    expect(differs(0.8 * 1.009, 0.8)).toBe(false);
    expect(differs(0.8 * 1.011, 0.8)).toBe(true);
    // Home never cuts; within 1 % of 4:5 the media fills the card and no matte is drawn.
    expect(homeFrame("Reel", 1000, 1270).cropped).toBe(false);
    expect(homeMatte(1000 / 1255, homeFrame("Reel", 1000, 1255).ratio)).toBe(false);
    expect(homeMatte(1000 / 1270, homeFrame("Reel", 1000, 1270).ratio)).toBe(true);
  });

  it("names the usual shapes, and the rest with two decimals", () => {
    expect(ratioName(0.8)).toBe("4:5");
    expect(ratioName(1)).toBe("1:1");
    expect(ratioName(1.5)).toBe("3:2");
    expect(ratioName(4 / 3)).toBe("4:3");
    expect(ratioName(16 / 9)).toBe("16:9");
    expect(ratioName(1.91)).toBe("1.91:1");
    expect(ratioName(9 / 16)).toBe("9:16");
    expect(ratioName(1.62)).toBe("1.62:1");
  });
});

describe("feedRatio still answers with the old names", () => {
  it("re-exports the Home range", () => {
    expect(MIN_RATIO).toBe(HOME_MIN);
    expect(MAX_RATIO).toBe(HOME_MAX);
    expect(clampFeedRatio(0.5)).toBe(0.8);
  });
});

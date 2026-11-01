// One frame rule per kind (create-v3 spec section 1): the boxes every surface takes from
// src/lib/media/frames.ts, for every kind against the shapes phones make, and the sizes in 1.3.
// Since the owner's report of 30 Oct 2026, nothing is cut unless the creator chooses to crop: the
// whole-photo rules (photoFit, wholeBox, wholeIn, viewFit) and a Reel's whole stage. Since 1 Nov
// 2026 photos use the photo range, 9:16 to 1.91:1, on a plain black matte; Home videos (stored
// Reel) keep the 4:5 to 1.91:1 window.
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
  homeCardSize,
  homeFrame,
  homeWindow,
  photoFit,
  PHOTO_MATTE,
  PHOTO_TALLEST,
  clampPhoto,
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
import {
  clampFeedRatio,
  clampPhotoRatio,
  MAX_RATIO,
  MIN_RATIO,
} from "../../src/lib/media/feedRatio";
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

describe("the photo range (reels-rename 5.1)", () => {
  it("is 9:16 to 1.91:1, with a plain black matte", () => {
    expect(PHOTO_TALLEST).toBe(9 / 16);
    expect(PHOTO_TALLEST).toBeCloseTo(0.5625);
    expect(PHOTO_MATTE).toBe("#000000");
    expect(clampPhoto(0.3)).toBe(9 / 16);
    expect(clampPhoto(0.467)).toBe(9 / 16);
    expect(clampPhoto(9 / 16)).toBe(9 / 16);
    expect(clampPhoto(0.8)).toBe(0.8);
    expect(clampPhoto(1.5)).toBe(1.5);
    expect(clampPhoto(4)).toBe(1.91);
    expect(clampPhotoRatio(0.5)).toBe(9 / 16);
  });
});

describe("homeFrame: the Home card", () => {
  it("takes a photo's, GIF's or Write cover's own shape from 9:16 to 1.91:1", () => {
    for (const kind of ["Photo", "Gif", "Write"] as const) {
      for (const [name, w, h] of SHAPES) {
        const f = homeFrame(kind, w, h);
        const raw = w / h;
        expect(f.fit, `${kind} ${name}`).toBe("cover");
        expect(f.ratio, `${kind} ${name}`).toBeCloseTo(
          Math.min(HOME_MAX, Math.max(PHOTO_TALLEST, raw)),
        );
        expect(f.cropped, `${kind} ${name}`).toBe(
          raw < PHOTO_TALLEST * 0.99 || raw > HOME_MAX * 1.01,
        );
      }
    }
  });

  it("the owner's 9:19.3 photo shows whole at 9:16; a 9:16 photo exactly; a panorama at 1.91", () => {
    expect(homeFrame("Photo", 467, 1000)).toEqual({ ratio: 9 / 16, fit: "cover", cropped: true });
    expect(viewFit(0.467, homeFrame("Photo", 467, 1000).ratio)).toBe("contain");
    expect(homeFrame("Photo", 1080, 1920)).toEqual({ ratio: 9 / 16, fit: "cover", cropped: false });
    expect(viewFit(9 / 16, 9 / 16)).toBe("cover");
    expect(homeFrame("Photo", 4000, 1000).ratio).toBe(1.91);
    expect(viewFit(4, 1.91)).toBe("contain");
  });

  it("keeps a Home video's (stored Reel) window: 4:5 to 1.91:1", () => {
    for (const [name, w, h] of SHAPES) {
      const f = homeFrame("Reel", w, h);
      const raw = w / h;
      expect(f.ratio, name).toBeCloseTo(Math.min(HOME_MAX, Math.max(HOME_MIN, raw)));
      expect(f.cropped, name).toBe(raw < HOME_MIN * 0.99 || raw > HOME_MAX * 1.01);
    }
    expect(homeFrame("Reel", 9, 16)).toEqual({ ratio: 0.8, fit: "cover", cropped: true });
  });

  it("shows 70.3 % of a 9:16 Reel's height and a 16:9 Reel whole", () => {
    const tall = homeFrame("Reel", 1080, 1920);
    expect(tall.ratio).toBe(0.8);
    expect(tall.cropped).toBe(true);
    expect((1080 / 1920 / 0.8) * 100).toBeCloseTo(70.3, 1);
    const wide = homeFrame("Reel", 1920, 1080);
    expect(wide.ratio).toBeCloseTo(16 / 9);
    expect(wide.cropped).toBe(false);
    // A 2.39:1 Reel shows the middle 79.9 % of its width at 1.91.
    expect((1.91 / 2.39) * 100).toBeCloseTo(79.9, 1);
    expect(homeFrame("Reel", 2390, 1000).cropped).toBe(true);
  });

  it("never takes a Video", () => {
    expect(() => homeFrame("Video", 1920, 1080)).toThrow();
  });

  it("uses 4:5 for an unknown size, uncut", () => {
    for (const [w, h] of [
      [0, 0],
      [Number.NaN, 100],
      [100, 0],
    ]) {
      expect(homeFrame("Photo", w, h)).toEqual({ ratio: 0.8, fit: "cover", cropped: false });
      expect(homeFrame("Reel", w, h)).toEqual({ ratio: 0.8, fit: "cover", cropped: false });
    }
  });
});

describe("the Full chip on a Home video (reels-rename 4)", () => {
  it("shows when Home cuts the video, or when it is longer than a minute", () => {
    expect(HOME_FULL_AFTER_SECONDS).toBe(60);
    // Cut: a 9:16 video in the 4:5 window, at any length.
    expect(homeFullChip(9 / 16, 12)).toBe(true);
    // Whole on Home and short: no chip.
    expect(homeFullChip(16 / 9, 40)).toBe(false);
    expect(homeFullChip(16 / 9, 60)).toBe(false);
    // Whole on Home but long-form (2:14): the chip, so it is watched with controls.
    expect(homeFullChip(16 / 9, 134)).toBe(true);
    expect(homeFullChip(null, 134)).toBe(true);
    // Nothing known yet: no chip.
    expect(homeFullChip(null, null)).toBe(false);
    expect(homeFullChip(16 / 9, Number.NaN)).toBe(false);
  });
});

describe("detailFrame: the post sheet", () => {
  it("contains everything: photos in the photo range, a Reel 9:16 to 1.91, a Video 9:16 to 16:9", () => {
    for (const [name, w, h] of SHAPES) {
      const raw = w / h;
      const c = (lo: number, hi: number) => Math.min(hi, Math.max(lo, raw));
      expect(detailFrame("Photo", w, h).ratio, name).toBeCloseTo(c(PHOTO_TALLEST, HOME_MAX));
      expect(detailFrame("Gif", w, h).ratio, name).toBeCloseTo(c(PHOTO_TALLEST, HOME_MAX));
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
  it("shows a Reel whole from 9:20 to 16:9, saying when Home cuts it (owner, 30 Oct)", () => {
    for (const [name, w, h] of SHAPES) {
      const f = stageFrame(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(f.fit, name).toBe("contain");
      expect(f.ratio, name).toBeCloseTo(
        Math.min(VIDEO_STAGE_MAX, Math.max(VIDEO_STAGE_MIN, w / h)),
      );
      expect(f.cropped, name).toBe(homeFrame("Reel", w, h).cropped);
    }
    // The owner's tall Reel: the stage is 9:16, not a 4:5 slice of it.
    const tall = stageFrame(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] }));
    expect(tall.ratio).toBeCloseTo(9 / 16);
    expect(tall.cropped).toBe(true);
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
    expect(stageFrame(draft({ media: [tall, wide], aspect: "original" })).ratio).toBe(9 / 16);
    expect(stageFrame(draft({ media: [wide, tall], aspect: "1:1" })).ratio).toBe(1);
    expect(stageFrame(draft({ media: [] })).ratio).toBe(0.8);
  });
});

describe("postRatio: one shape for every photo", () => {
  it("is 4:5, 1:1, or photo 1's shape in the photo range at Original", () => {
    expect(postRatio("4:5", { width: 3000, height: 2000 })).toBe(0.8);
    expect(postRatio("1:1", { width: 3000, height: 2000 })).toBe(1);
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    expect(postRatio("original", { width: 3024, height: 4032 })).toBe(0.75);
    // A 9:16 photo at Original posts as a 9:16 file with nothing added.
    expect(postRatio("original", { width: 1080, height: 1920 })).toBe(9 / 16);
    expect(postRatio("original", { width: 1000, height: 3000 })).toBe(9 / 16);
    expect(postRatio("original", { width: 3000, height: 1000 })).toBe(1.91);
    expect(postRatio("original", { width: 0, height: 0 })).toBe(0.8);
    expect(postRatio("original", null)).toBe(0.8);
  });

  it("follows photo 1 after rotation (its size is after rotation)", () => {
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    expect(postRatio("original", { width: 2000, height: 3000 })).toBeCloseTo(2 / 3);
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

describe("wholeBox, wholeIn and homeWindow", () => {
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

  it("outlines the part of a tall or very wide Reel Home shows, and nothing for one Home shows whole", () => {
    // A 9:16 Reel in its own 9:16 box: the full width, the middle 70.3 % of the height.
    const tall = homeWindow(9 / 16, 9 / 16)!;
    expect(tall.w).toBeCloseTo(1);
    expect(tall.h).toBeCloseTo(0.5625 / 0.8);
    expect(tall.y).toBeCloseTo((1 - 0.5625 / 0.8) / 2);
    // A 2.39:1 Reel shown at 16:9 (bars above and below): the middle 79.9 % of its width.
    const wide = homeWindow(2.39, 16 / 9)!;
    expect(wide.w).toBeCloseTo(1.91 / 2.39, 3);
    expect(wide.h).toBeCloseTo(16 / 9 / 2.39, 3);
    expect(homeWindow(16 / 9, 16 / 9)).toBeNull();
    expect(homeWindow(0.8, 0.8)).toBeNull();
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
    // The owner's 0.467 photo in the 9:16 box its header gave the card: whole, black bars.
    const box = homeFrame("Photo", 224, 480).ratio;
    expect(box).toBeCloseTo(9 / 16, 6);
    expect(loadingFit(224 / 480, box)).toBe("contain");
    expect(loadingFit(9 / 16, 9 / 16)).toBe("cover");
    expect(loadingFit(1.505, 1.5)).toBe("cover");
    expect(loadingFit(4, 1.91)).toBe("contain");
  });
});

describe("first paint: a Home card's box before its media loads (reels-rename 5.3)", () => {
  it("takes the caller's ratio, then the stored size, then the header's, then 4:5", () => {
    const tall = { w: 1080, h: 2310 };
    const square = { w: 1000, h: 1000 };
    expect(firstPaintRatio("Photo", { initial: 1.5, stored: tall, header: square })).toBe(1.5);
    expect(firstPaintRatio("Photo", { stored: tall, header: square })).toBe(9 / 16);
    expect(firstPaintRatio("Photo", { stored: null, header: square })).toBe(1);
    expect(firstPaintRatio("Photo", { header: { w: 0, h: 0 } })).toBe(0.8);
    expect(firstPaintRatio("Photo", {})).toBe(0.8);
  });

  it("puts each source through the kind's frame", () => {
    expect(firstPaintRatio("Photo", { header: { w: 900, h: 1950 } })).toBe(9 / 16);
    expect(firstPaintRatio("Reel", { header: { w: 1080, h: 1920 } })).toBe(0.8);
    expect(firstPaintRatio("Photo", { initial: 0.3 })).toBe(9 / 16);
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

  it("a Home photo card at the spec's sizes (reels-rename 5.1): full width, no other height cap", () => {
    const card = (r: number, w: number) =>
      size(homeCardSize(homeFrame("Photo", r * 1000, 1000).ratio, w));
    expect(card(9 / 16, 360)).toEqual([360, 640]);
    expect(card(9 / 16, 412)).toEqual([412, 732.4]);
    expect(card(0.8, 360)).toEqual([360, 450]);
    expect(card(0.8, 412)).toEqual([412, 515]);
    expect(card(16 / 9, 360)).toEqual([360, 202.5]);
    expect(card(16 / 9, 412)).toEqual([412, 231.8]);
    // Taller than 9:16 (the owner's 0.467): the card is 9:16 and the photo whole inside it.
    expect(card(0.467, 360)).toEqual([360, 640]);
    const inBox = wholeIn(0.467, 9 / 16);
    expect(r1(inBox.w * 360)).toBe(298.9);
    expect(r1(((1 - inBox.w) / 2) * 360)).toBe(30.6);
    expect(r1(inBox.w * 412)).toBe(342.1);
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
    expect(homeFrame("Reel", 1000, 1255).cropped).toBe(false);
    expect(homeFrame("Reel", 1000, 1270).cropped).toBe(true);
    expect(homeFrame("Photo", 1000, 1786).cropped).toBe(false);
    expect(homeFrame("Photo", 1000, 1800).cropped).toBe(true);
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

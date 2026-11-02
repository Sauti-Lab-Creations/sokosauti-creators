// One frame rule per kind (create-v3 spec section 1): the boxes every surface takes from
// src/lib/media/frames.ts, for every kind against the shapes phones make, and the sizes in 1.3.
// Since the owner's report of 30 Oct 2026, nothing is cut unless the creator chooses to crop: the
// whole-photo rules (photoFit, postedRatio, wholeIn, viewFit) and a video's whole stage. Since 1 Nov
// 2026 (the owner, after #40 reached production, choosing "B Instagram 4:5": "Every card fills the
// width at Instagram's height, no black space") every Home card, photo, carousel or video, is its
// media's own shape kept within 4:5 to 1.91:1, filled by the media (cover): a taller one trimmed top
// and bottom, a wider one at the sides; the post sheet shows all of it.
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
  homePartIn,
  homeShows,
  homeTrimmed,
  clampHome,
  photoFit,
  PHOTO_MATTE,
  postRatio,
  postedRatio,
  ratioName,
  REEL_DOCK_H,
  REEL_WIDE,
  reelPlace,
  refitCrop,
  stageFrame,
  stageSize,
  tileFrame,
  tileSize,
  viewFit,
  wholeIn,
} from "../../src/lib/media/frames";
import { clampFeedRatio, MAX_RATIO, MIN_RATIO } from "../../src/lib/media/feedRatio";
import { draft, photo, video } from "../create/fixtures";
import {
  STORY_FOOT,
  STORY_NO_FOOT,
  STORY_TALL,
  STORY_TOP,
  storyPlace,
} from "../../src/lib/media/frames";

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

/** The part of media of shape `raw` a filled box of shape `box` keeps, 0 to 1. */
const kept = (raw: number, box: number) => Math.min(raw / box, box / raw);

describe("Home's rule (owner, 1 Nov 2026, B Instagram 4:5, after #40 reached production)", () => {
  it("is Instagram's 4:5 to 1.91:1, the same for photos and videos", () => {
    expect(HOME_MIN).toBe(4 / 5);
    expect(HOME_MAX).toBe(1.91);
    // The matte stays for viewers that show everything (the post sheet, the composer), never Home.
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
  it("takes every kind's own shape within 4:5 to 1.91:1 and is filled by it, trimming the rest", () => {
    for (const kind of ["Photo", "Gif", "Write", "Reel"] as const) {
      for (const [name, w, h] of HOME_SHAPES) {
        const f = homeFrame(kind, w, h);
        const raw = w / h;
        const at = `${kind} ${name}`;
        expect(f.fit, at).toBe("cover");
        expect(f.ratio, at).toBeCloseTo(Math.min(HOME_MAX, Math.max(HOME_MIN, raw)));
        // Trimmed exactly when the media is taller than 4:5 or wider than 1.91:1.
        const trims = raw < HOME_MIN * 0.99 || raw > HOME_MAX * 1.01;
        expect(f.cropped, at).toBe(trims);
        // What it trims: none in the range, else the part past the card.
        expect(homeTrimmed(raw, f.ratio), at).toBeCloseTo(1 - kept(raw, f.ratio), 9);
        if (!trims) expect(homeTrimmed(raw, f.ratio), at).toBeLessThan(0.011);
      }
    }
  });

  it("the owner's cases: the 9:19.5 carousel and the 9:16 videos fill 4:5, their middle shown", () => {
    // Kisha Dali's carousel (photo 1 decides the card): 4:5, top and bottom trimmed, no black.
    expect(homeFrame("Photo", 900, 1950)).toEqual({ ratio: 0.8, fit: "cover", cropped: true });
    expect(homeShows(900 / 1950, 0.8)).toEqual({
      x: 0,
      y: (1 - 900 / 1950 / 0.8) / 2,
      w: 1,
      h: 900 / 1950 / 0.8,
    });
    expect(homeTrimmed(900 / 1950, 0.8)).toBeCloseTo(0.423, 3);
    // Klks Luminary's and Ray Reginah's 9:16 Home videos: 4:5, about 30 % trimmed (the owner was
    // told "a 9:16 video loses about 30%").
    expect(homeFrame("Reel", 1080, 1920)).toEqual({ ratio: 0.8, fit: "cover", cropped: true });
    expect(homeTrimmed(9 / 16, 0.8)).toBeCloseTo(0.297, 3);
    // Ian Wambani's wide photo, "the direction I want": its own shape, filled, nothing trimmed.
    expect(homeFrame("Photo", 1600, 1000)).toEqual({ ratio: 1.6, fit: "cover", cropped: false });
    expect(homeTrimmed(1.6, 1.6)).toBe(0);
    // A panorama: 1.91, its sides trimmed.
    expect(homeFrame("Photo", 4000, 1000)).toEqual({ ratio: 1.91, fit: "cover", cropped: true });
    expect(homeShows(4, 1.91).w).toBeCloseTo(1.91 / 4);
    expect(homeShows(4, 1.91).x).toBeCloseTo((1 - 1.91 / 4) / 2);
  });

  it("never takes a Video", () => {
    expect(() => homeFrame("Video", 1920, 1080)).toThrow();
  });

  it("uses 4:5 for an unknown size, with nothing known to trim yet", () => {
    for (const [w, h] of [
      [0, 0],
      [Number.NaN, 100],
      [100, 0],
    ]) {
      expect(homeFrame("Photo", w, h)).toEqual({ ratio: 0.8, fit: "cover", cropped: false });
      expect(homeFrame("Reel", w, h)).toEqual({ ratio: 0.8, fit: "cover", cropped: false });
    }
    expect(homeShows(null, 0.8)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(homeShows(Number.NaN, 0.8)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(homeShows(0.5, null)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(homeTrimmed(undefined, 0.8)).toBe(0);
  });
});

describe("homeCardLayout: every Home card is filled, nothing empty", () => {
  // [shape, raw, 360 px: card w×h, media w×h, trimmed; 412 px: card w×h, media w×h], 0.1 px.
  type Row = [
    string,
    number,
    [number, number, number, number],
    [number, number, number, number],
    number,
  ];
  const TABLE: Row[] = [
    ["9:20", 9 / 20, [360, 450, 360, 800], [412, 515, 412, 915.6], 0.438],
    ["9:19.5", 9 / 19.5, [360, 450, 360, 780], [412, 515, 412, 892.7], 0.423],
    ["9:16", 9 / 16, [360, 450, 360, 640], [412, 515, 412, 732.4], 0.297],
    ["3:4", 3 / 4, [360, 450, 360, 480], [412, 515, 412, 549.3], 0.063],
    ["4:5", 4 / 5, [360, 450, 360, 450], [412, 515, 412, 515], 0],
    ["1:1", 1, [360, 360, 360, 360], [412, 412, 412, 412], 0],
    ["3:2", 3 / 2, [360, 240, 360, 240], [412, 274.7, 412, 274.7], 0],
    ["16:9", 16 / 9, [360, 202.5, 360, 202.5], [412, 231.8, 412, 231.8], 0],
    ["1.91", 1.91, [360, 188.5, 360, 188.5], [412, 215.7, 412, 215.7], 0],
    ["2.39", 2.39, [360, 188.5, 450.5, 188.5], [412, 215.7, 515.5, 215.7], 0.201],
    ["4:1", 4, [360, 188.5, 753.9, 188.5], [412, 215.7, 862.8, 215.7], 0.523],
  ];

  it("lays out every shape class on both phones as the table says", () => {
    for (const [name, raw, small, big, trimmed] of TABLE) {
      for (const [vw, [cw, ch, mw, mh]] of [
        [360, small],
        [412, big],
      ] as Array<[number, [number, number, number, number]]>) {
        const l = homeCardLayout(raw, vw);
        expect([r1(l.card.w), r1(l.card.h), r1(l.media.w), r1(l.media.h)], `${name} ${vw}`).toEqual(
          [cw, ch, mw, mh],
        );
        expect(Math.round(l.trimmed * 1000) / 1000, `${name} ${vw}`).toBe(trimmed);
      }
    }
  });

  it("fills the card with the media at its own shape, centred, never taller than 4:5 of the width", () => {
    for (const [name, w, h] of HOME_SHAPES) {
      const raw = w / h;
      for (const vw of [360, 390, 412, 480, 1280]) {
        const l = homeCardLayout(raw, vw);
        const at = `${name} ${vw}`;
        expect(l.card.w, at).toBe(Math.min(vw, 480));
        expect(l.card.h, at).toBeLessThanOrEqual(l.card.w * 1.25 + 1e-9);
        // The media keeps its own shape (never stretched) and covers the whole card: nothing empty.
        expect(l.media.w / l.media.h, at).toBeCloseTo(raw, 6);
        expect(l.media.x, at).toBeLessThanOrEqual(1e-9);
        expect(l.media.y, at).toBeLessThanOrEqual(1e-9);
        expect(l.media.x + l.media.w, at).toBeGreaterThanOrEqual(l.card.w - 1e-9);
        expect(l.media.y + l.media.h, at).toBeGreaterThanOrEqual(l.card.h - 1e-9);
        // Centred, and exactly as large as covering needs: it meets the card one way.
        expect(l.media.x + l.media.w / 2, at).toBeCloseTo(l.card.w / 2, 6);
        expect(l.media.y + l.media.h / 2, at).toBeCloseTo(l.card.h / 2, 6);
        expect(
          Math.abs(l.media.w - l.card.w) < 1e-6 || Math.abs(l.media.h - l.card.h) < 1e-6,
          at,
        ).toBe(true);
        // What is trimmed is what lies outside the card.
        const shown = (l.card.w * l.card.h) / (l.media.w * l.media.h);
        expect(l.trimmed, at).toBeCloseTo(1 - shown, 9);
        expect(l.trimmed > 0.011, at).toBe(differs(raw, l.card.w / l.card.h));
      }
    }
  });

  it("leaves room for the header and the actions on a 360 × 740 phone (owner's screenshots)", () => {
    // The app bar (76 px), a card's header (64) and action row (48) and the dock (65) leave the
    // media 487 px: every card fits, the tallest being 450.
    for (const [, w, h] of HOME_SHAPES) {
      expect(homeCardLayout(w / h, 360).card.h).toBeLessThanOrEqual(740 - 76 - 64 - 48 - 65);
    }
  });
});

describe("homePartIn: the part Home shows, framed over the whole media in the composer", () => {
  it("is null when the card shows all of it, or a shape is unknown", () => {
    expect(homePartIn(0.8, 0.8, 0.8)).toBeNull();
    expect(homePartIn(1.5, 1.5, 1.5)).toBeNull();
    expect(homePartIn(16 / 9, 16 / 9, 16 / 9)).toBeNull();
    expect(homePartIn(1000 / 1255, 0.8, 0.8)).toBeNull();
    expect(homePartIn(null, 0.8, 0.8)).toBeNull();
    expect(homePartIn(0.5, Number.NaN, 0.5)).toBeNull();
  });

  it("frames a tall photo's or video's 4:5 middle over all of it, in the stage's box", () => {
    // A 9:16 video on its own 9:16 stage: the frame is the full width and 0.703 of the height.
    const tall = homePartIn(9 / 16, 0.8, 9 / 16)!;
    expect(tall.x).toBe(0);
    expect(tall.w).toBe(1);
    expect(tall.h).toBeCloseTo(0.703, 3);
    expect(tall.y).toBeCloseTo((1 - 0.703125) / 2, 6);
    expect((tall.w / tall.h) * (9 / 16)).toBeCloseTo(0.8, 9);
    // A 9:20 photo on a 9:20 stage; a 9:21 one contained in the 9:20 stage (its box's floor).
    expect(homePartIn(9 / 20, 0.8, 9 / 20)!.h).toBeCloseTo(0.5625, 6);
    const tallest = homePartIn(9 / 21, 0.8, 9 / 20)!;
    expect(tallest.w).toBeCloseTo(9 / 21 / (9 / 20), 6);
    expect((tallest.w / tallest.h) * (9 / 20)).toBeCloseTo(0.8, 9);
  });

  it("frames a wide one's 1.91 middle, and a carousel slide's part in photo 1's card", () => {
    // A 2.39 video contained in its 16:9 cover box: the frame is the 1.91 middle of the strip.
    const wide = homePartIn(2.39, 1.91, 16 / 9)!;
    expect(wide.h).toBeCloseTo(16 / 9 / 2.39, 6);
    expect((wide.w / wide.h) * (16 / 9)).toBeCloseTo(1.91, 9);
    expect(wide.x + wide.w / 2).toBeCloseTo(0.5, 9);
    // A 16:9 slide of a 4:5 carousel, shown whole in the 4:5 stage: Home shows its 4:5 middle.
    const slide = homePartIn(16 / 9, 0.8, 0.8)!;
    expect(slide.w).toBeCloseTo(0.8 / (16 / 9), 6);
    expect((slide.w / slide.h) * 0.8).toBeCloseTo(0.8, 9);
  });
});

describe("the Full chip on a Home video", () => {
  it("shows when the card trims the video, or when it is longer than a minute", () => {
    expect(HOME_FULL_AFTER_SECONDS).toBe(60);
    // Taller than 4:5 (a 9:16 phone video's middle in its 4:5 card) or wider than 1.91: any length.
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
    // Exactly the shapes the card trims.
    for (const [name, w, h] of HOME_SHAPES) {
      expect(homeFullChip(w / h, 12), name).toBe(homeFrame("Reel", w, h).cropped);
    }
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

  it("shows every shape class Home trims whole, its whole frame inside the box", () => {
    for (const kind of ["Photo", "Gif", "Write", "Reel"] as const) {
      for (const [name, w, h] of HOME_SHAPES) {
        const f = detailFrame(kind, w, h);
        expect(f.fit, `${kind} ${name}`).toBe("contain");
        // Contained: the whole media lies inside the box, nothing past its edges.
        const at = wholeIn(w / h, f.ratio);
        expect(at.x, `${kind} ${name}`).toBeGreaterThanOrEqual(0);
        expect(at.y, `${kind} ${name}`).toBeGreaterThanOrEqual(0);
        expect(at.x + at.w, `${kind} ${name}`).toBeLessThanOrEqual(1 + 1e-9);
        expect(at.y + at.h, `${kind} ${name}`).toBeLessThanOrEqual(1 + 1e-9);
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
  it("shows a Home video (stored Reel) whole from 9:20 to 16:9, saying when Home trims it", () => {
    for (const [name, w, h] of HOME_SHAPES) {
      const f = stageFrame(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(f.fit, name).toBe("contain");
      expect(f.ratio, name).toBeCloseTo(
        Math.min(VIDEO_STAGE_MAX, Math.max(VIDEO_STAGE_MIN, w / h)),
      );
      expect(f.cropped, name).toBe(homeFrame("Reel", w, h).cropped);
    }
    // The owner's tall video: the stage is 9:16, the whole clip, with its 4:5 middle framed.
    const tall = stageFrame(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] }));
    expect(tall.ratio).toBeCloseTo(9 / 16);
    expect(tall.cropped).toBe(true);
    expect(homePartIn(9 / 16, clampHome(9 / 16), tall.ratio)!.h).toBeCloseTo(0.703, 3);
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
    expect(stageFrame(draft({ kind: "Reel", media: [unknown] })).cropped).toBe(false);
    expect(stageFrame(draft({ kind: "Video", media: [unknown] })).ratio).toBeCloseTo(16 / 9);
    expect(stageFrame(draft({ kind: "Video", media: [unknown] })).cropped).toBe(false);
  });

  it("shows photo 1 whole as it posts: its own shape at Original (9:20 to 1.91:1), else R", () => {
    const wide = photo({ width: 3000, height: 2000 });
    const tall = photo({ key: "t", width: 1080, height: 1920 });
    expect(stageFrame(draft({ media: [wide, tall], aspect: "original" })).ratio).toBeCloseTo(1.5);
    expect(stageFrame(draft({ media: [wide, tall], aspect: "original" })).cropped).toBe(false);
    // A 9:16 photo 1 posts whole: the stage is 9:16 and Home trims it to its 4:5 middle.
    const t = stageFrame(draft({ media: [tall, wide], aspect: "original" }));
    expect(t.ratio).toBeCloseTo(9 / 16);
    expect(t.cropped).toBe(true);
    // Cropped by the creator, or at 4:5 or 1:1, it posts at R: the stage is R and Home shows it all.
    const cropped = stageFrame(
      draft({
        media: [tall, wide],
        aspect: "original",
        crops: { t: { x: 0, y: 200, w: 1080, h: 1350 } },
      }),
    );
    expect(cropped.ratio).toBe(0.8);
    expect(cropped.cropped).toBe(false);
    expect(stageFrame(draft({ media: [tall, wide], aspect: "4:5" })).ratio).toBe(0.8);
    expect(stageFrame(draft({ media: [wide, tall], aspect: "1:1" })).ratio).toBe(1);
    // Past 9:20 or 1.91:1 the stage stops there and shows the photo whole in it.
    expect(
      stageFrame(draft({ media: [photo({ width: 1000, height: 3000 })], aspect: "original" }))
        .ratio,
    ).toBeCloseTo(9 / 20);
    expect(
      stageFrame(draft({ media: [photo({ width: 4000, height: 1000 })], aspect: "original" }))
        .ratio,
    ).toBe(1.91);
    expect(stageFrame(draft({ media: [] })).ratio).toBe(0.8);
  });
});

describe("postRatio: one shape for every photo", () => {
  it("is 4:5, 1:1, or photo 1's shape within Home's 4:5 to 1.91:1 at Original", () => {
    expect(postRatio("4:5", { width: 3000, height: 2000 })).toBe(0.8);
    expect(postRatio("1:1", { width: 3000, height: 2000 })).toBe(1);
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    // R for a 3:4, 9:16 or taller phone photo at Original is 4:5, the card's shape and the Crop
    // window; the photo itself posts whole at its own shape (postedRatio, below).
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

  it("posts a photo of another shape whole at Original, with no crop of the creator's", () => {
    // The owner's carousel: photo 1 is 3:2 (R 1.5); a 16:9, a 9:16 and a square post whole.
    expect(photoFit("original", wide169, 1.5)).toBe("contain");
    expect(photoFit("original", phone, 1.5)).toBe("contain");
    expect(photoFit("original", square, 1.5)).toBe("contain");
    // A single 9:16 phone photo, or a panorama, past Home's limits: whole, at its own shape.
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

describe("postedRatio: a photo's file is the photo, or the creator's frame of it (1 Nov 2026)", () => {
  it("is a whole photo's own shape, never R with a matte: 3:4, 9:16, 9:19.5, 9:20 and wider", () => {
    for (const [name, w, h] of HOME_SHAPES) {
      const p = { width: w, height: h };
      const R = postRatio("original", p);
      const posted = postedRatio("original", p, R);
      // At Original, uncropped: the file is the photo's own shape, whatever it is.
      expect(posted, name).toBeCloseTo(w / h, 9);
      // Home's card is R, filled by that file: it shows exactly the part homeShows names.
      expect(homeFrame("Photo", w, h).ratio, name).toBeCloseTo(R, 9);
    }
  });

  it("is R once the creator chooses a shape or crops, or for a slide of R's shape", () => {
    const phone = { width: 1080, height: 1920 };
    expect(postedRatio("4:5", phone, 0.8)).toBe(0.8);
    expect(postedRatio("1:1", phone, 1)).toBe(1);
    expect(postedRatio("original", phone, 0.8, { x: 0, y: 285, w: 1080, h: 1350 })).toBe(0.8);
    expect(postedRatio("original", { width: 3000, height: 2010 }, 1.5)).toBe(1.5);
    // A carousel's 16:9 slide in a 3:2 post posts whole at 16:9; a GIF always posts as it is.
    expect(postedRatio("original", { width: 1920, height: 1080 }, 1.5)).toBeCloseTo(16 / 9);
    expect(postedRatio("4:5", { width: 400, height: 400, gif: true }, 0.8)).toBe(1);
  });
});

describe("wholeIn", () => {
  it("places media whole and centred in a box, as fractions", () => {
    expect(wholeIn(1.5, 0.8)).toEqual({ x: 0, y: (1 - 0.8 / 1.5) / 2, w: 1, h: 0.8 / 1.5 });
    const tall = wholeIn(9 / 16, 1.5);
    expect(tall.h).toBe(1);
    expect(tall.w).toBeCloseTo(0.375);
    expect(tall.x).toBeCloseTo(0.3125);
    expect(wholeIn(1.5, 1.5)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});

describe("viewFit: the post sheet never cuts a photo (owner, 30 Oct)", () => {
  it("shows a file whole (contain) when it isn't within 1 % of its box", () => {
    // A 9:19.5 photo in the sheet's 9:16 box, a 1:1 GIF slide in a 3:2 carousel.
    expect(viewFit(9 / 19.5, 9 / 16)).toBe("contain");
    expect(viewFit(1, 1.5)).toBe("contain");
    expect(viewFit(3, 1.91)).toBe("contain");
  });

  it("fills the box with a file of its shape, and before the file's size is known", () => {
    expect(viewFit(0.8, 0.8)).toBe("cover");
    expect(viewFit(1.505, 1.5)).toBe("cover");
    expect(viewFit(null, 0.8)).toBe("cover");
    expect(viewFit(1.5, null)).toBe("cover");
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

describe("tileFrame", () => {
  it("makes profile tiles 4:5 (GRID_45), cover", () => {
    expect(tileFrame()).toEqual({ ratio: 0.8, fit: "cover", cropped: false });
  });
});

describe("reelPlace: the Reels tab (reels-fix 1.5)", () => {
  // Owner, 1 Nov 2026: one layout for every reel, "the content fits well inside the phone screens".
  // Each reel is contained and centred in its area of a column min(vw, 480) wide: above the 65 px
  // dock while it is shown, the whole screen while it is hidden.
  const PHONES: Array<[number, number]> = [
    [360, 640],
    [360, 740],
    [390, 844],
    [412, 915],
    [430, 932],
  ];
  // The spec's table, measured in Chromium on the prototype: per phone [width, height, top] above
  // the dock, then [width, height, top] on the whole screen.
  type Cell = [number, number, number, number, number, number];
  const TABLE: Array<[string, number, Cell[]]> = [
    [
      "9:20",
      9 / 20,
      [
        [258.8, 575, 0, 288, 640, 0],
        [303.8, 675, 0, 333, 740, 0],
        [350.5, 779, 0, 379.8, 844, 0],
        [382.5, 850, 0, 411.8, 915, 0],
        [390.1, 867, 0, 419.4, 932, 0],
      ],
    ],
    [
      "9:16",
      9 / 16,
      [
        [323.4, 575, 0, 360, 640, 0],
        [360, 640, 17.5, 360, 640, 50],
        [390, 693.3, 42.8, 390, 693.3, 75.3],
        [412, 732.4, 58.8, 412, 732.4, 91.3],
        [430, 764.4, 51.3, 430, 764.4, 83.8],
      ],
    ],
    [
      "3:4",
      3 / 4,
      [
        [360, 480, 47.5, 360, 480, 80],
        [360, 480, 97.5, 360, 480, 130],
        [390, 520, 129.5, 390, 520, 162],
        [412, 549.3, 150.3, 412, 549.3, 182.8],
        [430, 573.3, 146.8, 430, 573.3, 179.3],
      ],
    ],
    [
      "4:5",
      4 / 5,
      [
        [360, 450, 62.5, 360, 450, 95],
        [360, 450, 112.5, 360, 450, 145],
        [390, 487.5, 145.8, 390, 487.5, 178.3],
        [412, 515, 167.5, 412, 515, 200],
        [430, 537.5, 164.8, 430, 537.5, 197.3],
      ],
    ],
    [
      "1:1",
      1,
      [
        [360, 360, 107.5, 360, 360, 140],
        [360, 360, 157.5, 360, 360, 190],
        [390, 390, 194.5, 390, 390, 227],
        [412, 412, 219, 412, 412, 251.5],
        [430, 430, 218.5, 430, 430, 251],
      ],
    ],
    [
      "16:9",
      16 / 9,
      [
        [360, 202.5, 186.3, 360, 202.5, 218.8],
        [360, 202.5, 236.3, 360, 202.5, 268.8],
        [390, 219.4, 279.8, 390, 219.4, 312.3],
        [412, 231.8, 309.1, 412, 231.8, 341.6],
        [430, 241.9, 312.6, 430, 241.9, 345.1],
      ],
    ],
    [
      "2.39:1",
      2.39,
      [
        [360, 150.6, 212.2, 360, 150.6, 244.7],
        [360, 150.6, 262.2, 360, 150.6, 294.7],
        [390, 163.2, 307.9, 390, 163.2, 340.4],
        [412, 172.4, 338.8, 412, 172.4, 371.3],
        [430, 179.9, 343.5, 430, 179.9, 376],
      ],
    ],
  ];
  const drawn = (r: number, vw: number, vh: number, area: "above-dock" | "full-screen") => {
    const p = reelPlace(r, { vw, vh }, area);
    return [r1(p.media.w), r1(p.media.h), r1(p.media.y)];
  };
  /** Within 0.05 px of a cell (the table is Chromium's drawn box to 0.1 px, in 1/64 px units). */
  const near = (got: number[], want: number[]) =>
    got.every((v, i) => Math.abs(v - want[i]) <= 0.05 + 1e-9);

  it("keeps the dock and the Full screen threshold the spec names", () => {
    expect([REEL_DOCK_H, REEL_WIDE]).toEqual([65, 1.2]);
  });

  it("lays out the spec's 70 cells: 7 shapes on 5 phones, above the dock and on the whole screen", () => {
    for (const [name, r, cells] of TABLE) {
      PHONES.forEach(([vw, vh], i) => {
        const [sw, sh, sy, hw, hh, hy] = cells[i];
        const up = reelPlace(r, { vw, vh }, "above-dock").media;
        const full = reelPlace(r, { vw, vh }, "full-screen").media;
        expect(near([up.w, up.h, up.y], [sw, sh, sy]), `${name} ${vw}x${vh} shown`).toBe(true);
        expect(near([full.w, full.h, full.y], [hw, hh, hy]), `${name} ${vw}x${vh} hidden`).toBe(
          true,
        );
      });
    }
  });

  it("never puts a reel under the shown dock, never cuts one, and centres it across the column", () => {
    for (const [name, r] of TABLE) {
      for (const [vw, vh] of PHONES) {
        const up = reelPlace(r, { vw, vh }, "above-dock");
        // R3: nothing under the shown dock.
        expect(up.media.y + up.media.h, `${name} ${vw}x${vh}`).toBeLessThanOrEqual(vh - 65 + 1e-9);
        expect(up.area).toEqual({ w: vw, h: vh - 65 });
        for (const p of [up, reelPlace(r, { vw, vh }, "full-screen")]) {
          // R1: whole, inside its area, centred.
          expect(p.media.y).toBeGreaterThanOrEqual(0);
          expect(p.media.x).toBeGreaterThanOrEqual(0);
          expect(p.media.y + p.media.h).toBeLessThanOrEqual(p.area.h + 1e-9);
          expect(p.media.x + p.media.w).toBeLessThanOrEqual(p.area.w + 1e-9);
          expect(p.media.x).toBeCloseTo((p.area.w - p.media.w) / 2, 9);
          expect(p.media.y).toBeCloseTo((p.area.h - p.media.h) / 2, 9);
          expect(p.media.w / p.media.h).toBeCloseTo(r, 9);
        }
      }
    }
  });

  it("gives a 9:20 reel the whole screen's height while the dock is hidden (R2)", () => {
    for (const [vw, vh] of PHONES) {
      const p = reelPlace(9 / 20, { vw, vh }, "full-screen");
      expect(p.area).toEqual({ w: vw, h: vh });
      expect(p.media.h).toBe(vh);
      expect(p.media.y).toBe(0);
    }
  });

  it("keeps 3:4 and wider, and 9:16 from 390 wide, the same size in both areas: only the centre moves", () => {
    for (const [name, r] of TABLE) {
      for (const [vw, vh] of PHONES) {
        if (r < 3 / 4 && !(r === 9 / 16 && vw >= 390)) continue;
        const up = reelPlace(r, { vw, vh }, "above-dock");
        const full = reelPlace(r, { vw, vh }, "full-screen");
        expect([full.media.w, full.media.h], `${name} ${vw}x${vh}`).toEqual([
          up.media.w,
          up.media.h,
        ]);
        expect(full.media.y - up.media.y).toBeCloseTo(32.5, 9);
      }
    }
    // A taller reel grows into the full screen: 9:20 at 360×740 from 303.8×675 to 333×740.
    expect(drawn(9 / 20, 360, 740, "above-dock")).toEqual([303.8, 675, 0]);
    expect(drawn(9 / 20, 360, 740, "full-screen")).toEqual([333, 740, 0]);
  });

  it("offers Full screen from 1.2 wide", () => {
    expect(reelPlace(1.19, { vw: 360, vh: 740 }, "above-dock").wide).toBe(false);
    expect(reelPlace(1.2, { vw: 360, vh: 740 }, "above-dock").wide).toBe(true);
    expect(reelPlace(16 / 9, { vw: 412, vh: 915 }, "full-screen").wide).toBe(true);
    expect(reelPlace(1, { vw: 412, vh: 915 }, "full-screen").wide).toBe(false);
  });

  it("lays out an unknown or bad shape at 9:16, a desktop in the 480 column, and follows the dock's height", () => {
    const at916 = reelPlace(9 / 16, { vw: 360, vh: 740 }, "above-dock");
    expect(reelPlace(null, { vw: 360, vh: 740 }, "above-dock")).toEqual(at916);
    expect(reelPlace(undefined, { vw: 360, vh: 740 }, "above-dock")).toEqual(at916);
    expect(reelPlace(Number.NaN, { vw: 360, vh: 740 }, "above-dock")).toEqual(at916);
    expect(reelPlace(-1, { vw: 360, vh: 740 }, "above-dock")).toEqual(at916);
    expect(reelPlace(null, { vw: 360, vh: 740 }, "above-dock").wide).toBe(false);
    const desk = reelPlace(16 / 9, { vw: 1280, vh: 800 }, "full-screen");
    expect(desk.area).toEqual({ w: 480, h: 800 });
    expect(desk.media).toMatchObject({ x: 0, w: 480 });
    // A 34 px gesture bar under the dock (its safe-area padding): the area above it ends higher.
    const bar = reelPlace(9 / 20, { vw: 360, vh: 740, dock: 65 + 34 }, "above-dock");
    expect(bar.area.h).toBe(740 - 99);
    expect(bar.media.y + bar.media.h).toBeLessThanOrEqual(740 - 99);
    // The dock grows with the text size (the composer passes its strip): 130 % is 84.5 px.
    expect(reelPlace(9 / 16, { vw: 360, vh: 740, dock: 85 }, "above-dock").area.h).toBe(655);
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

  it("a Home card at the owner's sizes (1 Nov 2026): full width, at most 4:5 tall, filled", () => {
    const card = (r: number, w: number) =>
      size(homeCardSize(homeFrame("Photo", r * 1000, 1000).ratio, w));
    expect(card(9 / 16, 360)).toEqual([360, 450]);
    expect(card(9 / 16, 412)).toEqual([412, 515]);
    expect(card(0.8, 360)).toEqual([360, 450]);
    expect(card(0.8, 412)).toEqual([412, 515]);
    expect(card(16 / 9, 360)).toEqual([360, 202.5]);
    expect(card(16 / 9, 412)).toEqual([412, 231.8]);
    // The owner's 0.467: the card is 4:5 and the photo fills it, its middle 450 of 771 px shown.
    expect(card(0.467, 360)).toEqual([360, 450]);
    const shows = homeShows(0.467, 0.8);
    expect(shows.w).toBe(1);
    expect(r1(360 / 0.467)).toBe(770.9);
    expect(r1(shows.h * (360 / 0.467))).toBe(450);
    // A 4:1 panorama: 1.91, its middle 360 of 754 px shown.
    expect(card(4, 360)).toEqual([360, 188.5]);
    expect(r1(homeShows(4, 1.91).w * 188.5 * 4)).toBe(360);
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

describe("storyPlace: every story whole (creators-social SPEC §8.1)", () => {
  const SCREENS: Array<[number, number]> = [
    [360, 740],
    [412, 915],
  ];
  /** [shape, file w, file h, caption lines, footer, at 360 × 740, at 412 × 915]: kind, box, share. */
  type At = [
    kind: "tall" | "plate",
    left: number,
    top: number,
    w: number,
    h: number,
    share: number,
  ];
  const TABLE: Array<[string, number, number, number, number, At, At]> = [
    // The owner's case: a 9:19.5 poster, your own (Seen by / Add / Delete), no caption.
    [
      "9:19.5",
      720,
      1560,
      0,
      STORY_FOOT,
      ["tall", 9.2, 0, 341.5, 740, 94.9],
      ["tall", 0, 11.2, 412, 892.7, 97.6],
    ],
    [
      "9:16",
      720,
      1280,
      2,
      STORY_FOOT,
      ["tall", 0, 50, 360, 640, 86.5],
      ["tall", 0, 91.3, 412, 732.4, 80],
    ],
    // A 4:5 and a 1:1 with a one-line caption and no Message pill (not allowed).
    [
      "4:5",
      720,
      900,
      1,
      STORY_NO_FOOT,
      ["plate", 0, 144, 360, 450, 60.8],
      ["plate", 0, 199, 412, 515, 56.3],
    ],
    [
      "1:1",
      720,
      720,
      1,
      STORY_NO_FOOT,
      ["plate", 0, 189, 360, 360, 48.6],
      ["plate", 0, 250.5, 412, 412, 45],
    ],
    // A 16:9 video with a one-line caption and Message.
    [
      "16:9",
      960,
      540,
      1,
      STORY_FOOT,
      ["plate", 0, 241.8, 360, 202.5, 27.4],
      ["plate", 0, 314.6, 412, 231.8, 25.3],
    ],
    [
      "9:20",
      1080,
      2400,
      0,
      STORY_FOOT,
      ["tall", 13.5, 0, 333, 740, 92.5],
      ["tall", 0.1, 0, 411.8, 915, 99.9],
    ],
    [
      "3:4",
      3024,
      4032,
      0,
      STORY_FOOT,
      ["plate", 0, 121, 360, 480, 64.9],
      ["plate", 0, 173.8, 412, 549.3, 60],
    ],
  ];

  it("places each shape as the spec's table measured it, at 360 × 740 and 412 × 915", () => {
    for (const [name, w, h, capLines, footH, ...ats] of TABLE) {
      ats.forEach(([kind, left, top, bw, bh, share], i) => {
        const [W, H] = SCREENS[i]!;
        const p = storyPlace(W, H, w, h, { capLines, footH });
        expect([name, W, p.kind]).toEqual([name, W, kind]);
        expect([name, W, r1(p.left), r1(p.top), r1(p.width), r1(p.height)]).toEqual([
          name,
          W,
          left,
          top,
          bw,
          bh,
        ]);
        expect([name, W, r1(((p.width * p.height) / (W * H)) * 100)]).toEqual([name, W, share]);
      });
    }
  });

  it("never trims: the box is the file's shape, the largest that fits, inside the screen", () => {
    const shapes = [...TABLE.map(([, w, h]) => [w, h]), [4000, 1000], [1000, 4000], [1, 1]];
    for (const [W, H] of [...SCREENS, [480, 1040], [320, 568]] as Array<[number, number]>) {
      for (const [w, h] of shapes as Array<[number, number]>) {
        for (const capLines of [0, 3]) {
          const p = storyPlace(W, H, w, h, { capLines });
          expect(p.width / p.height).toBeCloseTo(w / h, 6);
          expect(p.left).toBeGreaterThanOrEqual(0);
          expect(p.top).toBeGreaterThanOrEqual(0);
          expect(p.left + p.width).toBeLessThanOrEqual(W + 1e-9);
          expect(p.top + p.height).toBeLessThanOrEqual(H + 1e-9);
          expect(Math.min(W - p.width, H - p.height)).toBeCloseTo(0, 6);
        }
      }
    }
  });

  it("is tall from 78 % of the screen's height; a plate sits under the top chrome", () => {
    expect(STORY_TALL).toBe(0.78);
    const at = (r: number) => storyPlace(360, 740, 1000 * r, 1000);
    expect(at(360 / (740 * 0.78)).kind).toBe("tall");
    expect(at(360 / (740 * 0.78) + 0.001).kind).toBe("plate");
    for (const r of [0.8, 1, 16 / 9, 4]) expect(at(r).top).toBeGreaterThanOrEqual(STORY_TOP);
    // A tall story is centred, the chrome over it.
    expect(storyPlace(360, 740, 9, 16).top).toBe(50);
  });

  it("lays a story out at 9:16 until its size is known (no stored size, Q6)", () => {
    for (const [w, h] of [
      [0, 0],
      [NaN, 100],
      [100, 0],
    ]) {
      expect(storyPlace(360, 740, w!, h!)).toEqual(storyPlace(360, 740, 1080, 1920));
    }
  });

  it("keeps a plate and its caption between the chrome and the footer, 8 px above centre", () => {
    const p = storyPlace(360, 740, 1, 1, { capLines: 3, footH: STORY_FOOT });
    const group = 360 + 14 + 3 * 22;
    expect(p.top).toBeCloseTo(STORY_TOP + (740 - STORY_FOOT - STORY_TOP - group) / 2 - 8, 6);
    // More than three lines count as three (the caption shows three).
    expect(storyPlace(360, 740, 1, 1, { capLines: 9 })).toEqual(
      storyPlace(360, 740, 1, 1, { capLines: 3 }),
    );
  });
});

describe("cropped at 1 %, and ratio names", () => {
  it("counts shapes within 1 % as the same", () => {
    expect(differs(0.8 * 1.009, 0.8)).toBe(false);
    expect(differs(0.8 * 1.011, 0.8)).toBe(true);
    // Within 1 % of 4:5 Home counts nothing as trimmed (and trims under 1 %); past it, it does.
    expect(homeFrame("Reel", 1000, 1255).cropped).toBe(false);
    expect(homeTrimmed(1000 / 1255, 0.8)).toBeLessThan(0.01);
    expect(homeFrame("Reel", 1000, 1270).cropped).toBe(true);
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

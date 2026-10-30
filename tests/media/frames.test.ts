// One frame rule per kind (create-v3 spec section 1): the boxes every surface takes from
// src/lib/media/frames.ts, for every kind against the shapes phones make, and the sizes in 1.3.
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
  detailSlideFit,
  differs,
  draftPhotoRatio,
  gifSetsShape,
  homeCardSize,
  homeFrame,
  postRatio,
  ratioName,
  refitCrop,
  stageFrame,
  stageSize,
  tileFrame,
  tileSize,
  videosBand,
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

describe("homeFrame: the Home card", () => {
  it("fills 4:5 to 1.91:1 for photos, GIFs and Reels, and cuts what is outside", () => {
    for (const kind of ["Photo", "Gif", "Reel", "Write"] as const) {
      for (const [name, w, h] of SHAPES) {
        const f = homeFrame(kind, w, h);
        const raw = w / h;
        expect(f.fit, `${kind} ${name}`).toBe("cover");
        expect(f.ratio, `${kind} ${name}`).toBeCloseTo(Math.min(HOME_MAX, Math.max(HOME_MIN, raw)));
        expect(f.cropped, `${kind} ${name}`).toBe(raw < HOME_MIN * 0.99 || raw > HOME_MAX * 1.01);
      }
    }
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

describe("detailFrame: the post sheet", () => {
  it("contains everything: photos clamped to Home, a Reel 9:16 to 1.91, a Video 9:16 to 16:9", () => {
    for (const [name, w, h] of SHAPES) {
      const raw = w / h;
      const c = (lo: number, hi: number) => Math.min(hi, Math.max(lo, raw));
      expect(detailFrame("Photo", w, h).ratio, name).toBeCloseTo(c(HOME_MIN, HOME_MAX));
      expect(detailFrame("Gif", w, h).ratio, name).toBeCloseTo(c(HOME_MIN, HOME_MAX));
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
  it("is the Home card for a Reel, cover, centred", () => {
    for (const [name, w, h] of SHAPES) {
      const f = stageFrame(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(f, name).toEqual(homeFrame("Reel", w, h));
    }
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
  it("is 4:5, 1:1, or photo 1's clamped shape at Original", () => {
    expect(postRatio("4:5", { width: 3000, height: 2000 })).toBe(0.8);
    expect(postRatio("1:1", { width: 3000, height: 2000 })).toBe(1);
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    expect(postRatio("original", { width: 3024, height: 4032 })).toBe(0.8);
    expect(postRatio("original", { width: 1000, height: 3000 })).toBe(0.8);
    expect(postRatio("original", { width: 3000, height: 1000 })).toBe(1.91);
    expect(postRatio("original", { width: 0, height: 0 })).toBe(0.8);
    expect(postRatio("original", null)).toBe(0.8);
  });

  it("follows photo 1 after rotation (its size is after rotation)", () => {
    expect(postRatio("original", { width: 3000, height: 2000 })).toBeCloseTo(1.5);
    expect(postRatio("original", { width: 2000, height: 3000 })).toBe(0.8);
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

describe("detailSlideFit: a carousel slide in the post sheet", () => {
  it("centre-cuts a GIF slide as every other surface does, and shows a JPEG slide whole", () => {
    expect(detailSlideFit("https://x.co/u/1-slide-2.gif")).toBe("cover");
    expect(detailSlideFit("https://x.co/u/1-slide-2.GIF?token=a")).toBe("cover");
    expect(detailSlideFit("https://x.co/u/1-slide-1.jpg")).toBe("contain");
    expect(detailSlideFit("https://x.co/u/gif/1-slide-1.jpg")).toBe("contain");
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
    expect(homeFrame("Photo", 1000, 1255).cropped).toBe(false);
    expect(homeFrame("Photo", 1000, 1270).cropped).toBe(true);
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

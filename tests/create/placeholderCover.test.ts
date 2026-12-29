// The branded placeholder cover (posted when the composer could not capture a frame) is drawn at the
// clip's own shape (home-fit review): a Home card, the post sheet and the Reels tab take a video's
// first box from its poster's header, so a 16:9 clip with the old 720 × 1280 placeholder started
// as a 4:5 card on the matte and collapsed to 16:9 when its metadata arrived.
import { describe, expect, it } from "vitest";
import { placeholderSize } from "../../src/lib/create/cover";
import { firstPaintRatio } from "../../src/lib/media/frames";

describe("placeholderSize", () => {
  it("is the clip's shape with its long edge 1280", () => {
    expect(placeholderSize({ width: 1080, height: 1920 })).toEqual({ width: 720, height: 1280 });
    expect(placeholderSize({ width: 1920, height: 1080 })).toEqual({ width: 1280, height: 720 });
    expect(placeholderSize({ width: 1080, height: 1080 })).toEqual({ width: 1280, height: 1280 });
    expect(placeholderSize({ width: 1080, height: 1350 })).toEqual({ width: 1024, height: 1280 });
    expect(placeholderSize({ width: 1080, height: 2340 })).toEqual({ width: 591, height: 1280 });
  });

  it("is 720 × 1280 when the clip's size isn't known", () => {
    for (const clip of [undefined, null, { width: 0, height: 0 }, { width: 1080, height: 0 }]) {
      expect(placeholderSize(clip)).toEqual({ width: 720, height: 1280 });
    }
    expect(placeholderSize({ width: Number.NaN, height: 1080 })).toEqual({
      width: 720,
      height: 1280,
    });
  });

  it("keeps a short edge the circle and initials fit on (a clip wider than 8:1)", () => {
    expect(placeholderSize({ width: 4000, height: 400 })).toEqual({ width: 1280, height: 160 });
    expect(placeholderSize({ width: 400, height: 4000 })).toEqual({ width: 160, height: 1280 });
  });

  it("gives a Home video its own card at first paint, from the placeholder's header", () => {
    for (const [w, h, card] of [
      [1920, 1080, 16 / 9],
      [1080, 1080, 1],
      [1080, 1920, 0.8],
      [1080, 1350, 0.8],
    ] as const) {
      const size = placeholderSize({ width: w, height: h });
      const header = { w: size.width, h: size.height };
      expect(firstPaintRatio("Reel", { header }), `${w}x${h}`).toBeCloseTo(card, 2);
    }
  });
});

// Home's cover draws an image wider than its card as tall as the card (owner, 1 Nov 2026, "B
// Instagram 4:5"): a 4:1 panorama in its 1.91 card is drawn about 2.1 times the card's width, a 16:9
// slide in a 4:5 carousel's card 2.2 times. `sizes` said the card's width, so the browser fetched a
// rendition about half as wide as drawn (1080 px for 2400 device px on a 360 px phone at 3×) and
// enlarged it about 2×. The review measured that in Chromium (home-45/review-media); the harness's
// Storage stand-in measures the fix (home-45/BUILD-NOTES.md).
import { describe, expect, it } from "vitest";
import {
  HOME_WIDE_WIDTHS,
  HOME_WIDEST,
  HOME_WIDTHS,
  homeCoverScale,
  homeImageSources,
} from "../../src/lib/media/thumb";
import { clampHome } from "../../src/lib/media/frames";

const URL_ = "https://x.supabase.co/storage/v1/object/public/creator-media/u/1-cover.jpg";
const widths = (srcSet: string) => srcSet.split(", ").map((c) => Number(/ (\d+)w$/.exec(c)![1]));

describe("Home's renditions follow the width the cover draws", () => {
  it("a tall or in-range image is drawn as wide as its card: sizes is the card's", () => {
    for (const raw of [9 / 19.5, 9 / 16, 3 / 4, 4 / 5, 1, 3 / 2, 16 / 9, 1.91]) {
      const { sizes, srcSet } = homeImageSources(URL_, raw, clampHome(raw));
      expect(sizes, String(raw)).toBe("(max-width: 640px) 100vw, 480px");
      expect(widths(srcSet)).toEqual([...HOME_WIDTHS]);
    }
    // Unknown shape (before its header): the card's width.
    expect(homeImageSources(URL_, null, 0.8).sizes).toBe("(max-width: 640px) 100vw, 480px");
    expect(HOME_WIDTHS).toEqual([480, 720, 1080, 1440]);
  });

  it("a slide wider than its card asks for a wider rendition than a slide that fits", () => {
    // A 16:9 slide in a 9:19.5 carousel's 4:5 card: drawn 2.22 × the card's width.
    const wide = homeImageSources(URL_, 16 / 9, 0.8);
    expect(homeCoverScale(16 / 9, 0.8)).toBe(2.25);
    expect(wide.sizes).toBe("(max-width: 640px) 225vw, 1080px");
    expect(widths(wide.srcSet)).toEqual([480, 720, 1080, 1440, HOME_WIDEST]);
    // A 4:3 slide: 1.67 × (1.7 in steps of 0.05, 1836 px), the 1920 rung.
    expect(widths(homeImageSources(URL_, 4 / 3, 0.8).srcSet)).toEqual([480, 720, 1080, 1440, 1920]);
    // A 1:1 slide in the same card: 1.25 ×.
    const square = homeImageSources(URL_, 1, 0.8);
    expect(square.sizes).toBe("(max-width: 640px) 125vw, 600px");
    // 1350 device px drawn: the 1440 rendition covers it, nothing is added.
    expect(widths(square.srcSet)).toEqual([...HOME_WIDTHS]);
    // A 9:16 slide in the same card is drawn as wide as the card.
    expect(homeImageSources(URL_, 9 / 16, 0.8).sizes).toBe("(max-width: 640px) 100vw, 480px");
  });

  it("a panorama alone: its 1.91 card, drawn 2.09 × wide, the stored file's width offered", () => {
    const pano = homeImageSources(URL_, 4, clampHome(4));
    expect(pano.sizes).toBe("(max-width: 640px) 210vw, 1008px");
    // 1080 × 4 / 1.91 = 2262 (the bake stores a 4:1 panorama 2262 × 566): the 2400 rung.
    expect(widths(pano.srcSet)).toEqual([480, 720, 1080, 1440, 2400]);
    expect(HOME_WIDE_WIDTHS).toEqual([1920, 2400]);
    // Never wider than Storage's widest whole photo.
    expect(Math.max(...widths(homeImageSources(URL_, 20, 1.91).srcSet))).toBe(HOME_WIDEST);
  });

  it("a pixel's rounding in the loaded rendition changes nothing (no second request for it)", () => {
    // The panorama's shape read from its 1080, 2262 and 2400 renditions.
    const seen = new Set(
      [1080 / 270, 2262 / 566, 2259 / 565, 2400 / 600, 2265 / 567].map(
        (raw) =>
          homeImageSources(URL_, raw, 1.91).srcSet + "|" + homeImageSources(URL_, raw, 1.91).sizes,
      ),
    );
    expect(seen.size).toBe(1);
  });

  it("each rendition is Storage's render URL at that width, never cut (resize=contain)", () => {
    const { srcSet } = homeImageSources(URL_, 16 / 9, 0.8);
    for (const c of srcSet.split(", ")) {
      expect(c).toMatch(
        /\/storage\/v1\/render\/image\/public\/creator-media\/u\/1-cover\.jpg\?width=\d+&resize=contain&quality=70 \d+w$/,
      );
    }
  });
});

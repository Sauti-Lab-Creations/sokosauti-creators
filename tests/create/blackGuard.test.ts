// The black-photo guard and the worker's self-test (create-v3 2.5 and 2.6): when a photo counts as
// black, when the 2×2 pattern reads back true, and what a black prepared photo does to the post.
import { describe, expect, it } from "vitest";
import { BLACK_MAX, PhotoBlackError, isBlack, isPhotoBlack } from "../../src/lib/create/blackGuard";
import { SELF_TEST_PIXELS, selfTestPasses } from "../../src/lib/create/compressImage";
import { failureCopy } from "../../src/lib/upload/errors";

const rgba = (...px: Array<[number, number, number]>) =>
  new Uint8ClampedArray(px.flatMap(([r, g, b]) => [r, g, b, 255]));

describe("isBlack", () => {
  it("is black only when no channel of any pixel is above 3", () => {
    expect(BLACK_MAX).toBe(3);
    expect(isBlack(rgba([0, 0, 0], [3, 3, 3], [1, 2, 3]))).toBe(true);
    expect(isBlack(rgba([0, 0, 0], [0, 4, 0]))).toBe(false);
    // A night photo with one dim light somewhere is not black.
    const night = Array.from({ length: 256 }, (_, i): [number, number, number] =>
      i === 200 ? [12, 9, 6] : [1, 1, 2],
    );
    expect(isBlack(rgba(...night))).toBe(false);
  });

  it("ignores alpha, and never calls nothing black", () => {
    expect(isBlack(new Uint8ClampedArray([0, 0, 0, 0, 2, 2, 2, 0]))).toBe(true);
    expect(isBlack(new Uint8ClampedArray([]))).toBe(false);
  });
});

describe("the worker's self-test", () => {
  const pattern = SELF_TEST_PIXELS.map(([r, g, b]) => [r, g, b] as [number, number, number]);

  it("passes the pattern read back exactly, or within 16 levels", () => {
    expect(selfTestPasses(rgba(...pattern))).toBe(true);
    const off = pattern.map(([r, g, b]): [number, number, number] => [
      Math.max(0, r - 16),
      Math.min(255, g + 16),
      Math.max(0, b - 10),
    ]);
    expect(selfTestPasses(rgba(...off))).toBe(true);
  });

  it("fails an all-black canvas, or one more than 16 levels off", () => {
    expect(selfTestPasses(rgba([0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]))).toBe(false);
    const red = pattern.map((p, i): [number, number, number] => (i === 0 ? [238, 0, 0] : p));
    expect(selfTestPasses(rgba(...red))).toBe(false);
    expect(selfTestPasses(new Uint8ClampedArray(8))).toBe(false);
  });
});

describe("a black prepared photo", () => {
  it("is recognised across the worker boundary by its name", () => {
    expect(isPhotoBlack(new PhotoBlackError())).toBe(true);
    expect(isPhotoBlack(Object.assign(new Error("x"), { name: "PhotoBlackError" }))).toBe(true);
    expect(isPhotoBlack(new Error("Encode failed"))).toBe(false);
    expect(isPhotoBlack(null)).toBe(false);
  });

  it("fails the post with the phone's words, not a file format's", () => {
    const ctx = { kind: "Photo" as const, photos: 1, collab: null, pct: 5, cellular: false };
    expect(failureCopy("bad_file", { ...ctx, detail: "photoBlack" }).body).toBe(
      "We couldn't prepare this photo on this phone.",
    );
    expect(failureCopy("bad_file", ctx).body).toBe(
      "SokoSauti couldn't read this photo. Save it as a JPG, or choose another photo.",
    );
  });
});

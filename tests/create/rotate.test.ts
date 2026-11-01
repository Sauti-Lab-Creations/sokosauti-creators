// Rotate (create-v3 5.6): a crop in rotated pixels maps back to the source for every quarter turn,
// the draw transform puts each source corner where the rotated photo has it, and sizes swap.
import { describe, expect, it } from "vitest";
import {
  drawTransform,
  nextRotation,
  rotatedSize,
  sourceRect,
  swapsSides,
} from "../../src/lib/create/rotate";
import type { CropRect, Rotation } from "../../src/components/create/types";

const W = 400;
const H = 300;

/** Where source pixel (sx, sy) of a W × H photo lands after turning it `r` clockwise. */
function turn(r: Rotation, sx: number, sy: number): [number, number] {
  switch (r) {
    case 90:
      return [H - sy, sx];
    case 180:
      return [W - sx, H - sy];
    case 270:
      return [sy, W - sx];
    default:
      return [sx, sy];
  }
}

/** The rotated rectangle a source rectangle turns into. */
function rotatedRect(r: Rotation, s: CropRect): CropRect {
  const a = turn(r, s.x, s.y);
  const b = turn(r, s.x + s.w, s.y + s.h);
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    w: Math.abs(a[0] - b[0]),
    h: Math.abs(a[1] - b[1]),
  };
}

describe("rotation steps and sizes", () => {
  it("turns a quarter at a time and wraps", () => {
    expect(nextRotation(undefined)).toBe(90);
    expect(nextRotation(90)).toBe(180);
    expect(nextRotation(180)).toBe(270);
    expect(nextRotation(270)).toBe(0);
  });

  it("swaps width and height at 90° and 270° only", () => {
    expect(rotatedSize(W, H, 0)).toEqual({ width: W, height: H });
    expect(rotatedSize(W, H, 90)).toEqual({ width: H, height: W });
    expect(rotatedSize(W, H, 180)).toEqual({ width: W, height: H });
    expect(rotatedSize(W, H, 270)).toEqual({ width: H, height: W });
    expect(swapsSides(undefined)).toBe(false);
  });
});

describe("sourceRect", () => {
  const crops: CropRect[] = [
    { x: 0, y: 0, w: 120, h: 150 },
    { x: 30, y: 210, w: 200, h: 100 },
    { x: 180, y: 0, w: 120, h: 400 },
  ];

  for (const r of [0, 90, 180, 270] as Rotation[]) {
    it(`round-trips at ${r}°`, () => {
      const size = rotatedSize(W, H, r);
      for (const crop of crops) {
        if (crop.x + crop.w > size.width || crop.y + crop.h > size.height) continue;
        const src = sourceRect(crop, r, W, H);
        // Inside the source, and turning it gives back the crop.
        expect(src.x).toBeGreaterThanOrEqual(0);
        expect(src.y).toBeGreaterThanOrEqual(0);
        expect(src.x + src.w).toBeLessThanOrEqual(W);
        expect(src.y + src.h).toBeLessThanOrEqual(H);
        expect(rotatedRect(r, src)).toEqual(crop);
      }
    });
  }

  it("follows the spec's formulas", () => {
    const c = { x: 10, y: 20, w: 30, h: 40 };
    expect(sourceRect(c, 0, W, H)).toEqual(c);
    expect(sourceRect(c, 90, W, H)).toEqual({ x: 20, y: H - 10 - 30, w: 40, h: 30 });
    expect(sourceRect(c, 180, W, H)).toEqual({ x: W - 10 - 30, y: H - 20 - 40, w: 30, h: 40 });
    expect(sourceRect(c, 270, W, H)).toEqual({ x: W - 20 - 40, y: 10, w: 40, h: 30 });
  });
});

describe("drawTransform", () => {
  /** Where the transform sends point (u, v) of the drawing box. */
  const apply = (m: number[], u: number, v: number) => [
    m[0] * u + m[2] * v + m[4],
    m[1] * u + m[3] * v + m[5],
  ];

  for (const r of [0, 90, 180, 270] as Rotation[]) {
    it(`draws the source the right way round at ${r}°`, () => {
      // The whole photo into an output of its rotated size, 1:1.
      const out = rotatedSize(W, H, r);
      const t = drawTransform(r, out.width, out.height);
      expect({ w: t.w, h: t.h }).toEqual({ w: W, h: H });
      // Each source corner lands where turning the photo puts it.
      for (const [sx, sy] of [
        [0, 0],
        [W, 0],
        [0, H],
        [W, H],
      ]) {
        expect(apply(t.m, sx, sy)).toEqual(turn(r, sx, sy));
      }
    });
  }
});

// Rotate in Crop (create-v3 5.6): a photo turned a quarter turn clockwise at a time. A rotated
// photo's width, height, preview and crop are all in rotated pixels, so every frame rule works
// unchanged; only the bake maps the crop back to the source with `sourceRect` and draws it with one
// transform (`drawTransform`), with no intermediate bitmap. Pure and tested in node
// (tests/create/rotate.test.ts).
import type { CropRect, Rotation } from "@/components/create/types";

/** The next quarter turn clockwise. */
export function nextRotation(r: Rotation | undefined): Rotation {
  return (((r ?? 0) + 90) % 360) as Rotation;
}

/** Whether a rotation swaps width and height. */
export function swapsSides(r: Rotation | undefined): boolean {
  return r === 90 || r === 270;
}

/** The size after rotation of a `w` × `h` image. */
export function rotatedSize(w: number, h: number, r: Rotation | undefined) {
  return swapsSides(r) ? { width: h, height: w } : { width: w, height: h };
}

/**
 * Where a crop in rotated pixels lies in the source (`w` × `h`, the size before rotation):
 * 0° (x, y, cw, ch); 90° (y, h − x − cw, ch, cw); 180° (w − x − cw, h − y − ch, cw, ch);
 * 270° (w − y − ch, x, ch, cw).
 */
export function sourceRect(
  crop: CropRect,
  r: Rotation | undefined,
  w: number,
  h: number,
): CropRect {
  const { x, y, w: cw, h: ch } = crop;
  switch (r ?? 0) {
    case 90:
      return { x: y, y: h - x - cw, w: ch, h: cw };
    case 180:
      return { x: w - x - cw, y: h - y - ch, w: cw, h: ch };
    case 270:
      return { x: w - y - ch, y: x, w: ch, h: cw };
    default:
      return { ...crop };
  }
}

/**
 * The canvas transform that draws a source rectangle rotated into a `dw` × `dh` output, and the
 * box to draw it into: 90° translate(dw, 0) rotate(π/2) into (0, 0, dh, dw); 180° translate(dw, dh)
 * rotate(π); 270° translate(0, dh) rotate(−π/2) into (0, 0, dh, dw). As `setTransform(a, b, c, d,
 * e, f)` arguments.
 */
export function drawTransform(
  r: Rotation | undefined,
  dw: number,
  dh: number,
): { m: [number, number, number, number, number, number]; w: number; h: number } {
  switch (r ?? 0) {
    case 90:
      return { m: [0, 1, -1, 0, dw, 0], w: dh, h: dw };
    case 180:
      return { m: [-1, 0, 0, -1, dw, dh], w: dw, h: dh };
    case 270:
      return { m: [0, -1, 1, 0, 0, dh], w: dh, h: dw };
    default:
      return { m: [1, 0, 0, 1, 0, 0], w: dw, h: dh };
  }
}

// The soft fill behind a whole photo (owner, 30 Oct 2026: nothing is cut unless the creator chooses
// to crop). A photo whose shape isn't the post's R is baked whole inside R, and the rest of R is
// the same photo drawn very small (FILL_EDGE on its long edge), scaled back up and darkened by
// FILL_DIM. Only drawImage and fillRect: no `ctx.filter` blur, so it works on every canvas the bake
// runs on, the CPU look path included (BAKE_CTX_FILTER ships false). The composer draws the same
// small fill into a <canvas> the page scales up, so the stage shows what is posted.
import type { CropRect, Rotation } from "@/components/create/types";
import { FILL_DIM, centerCrop, fillSize } from "@/lib/media/frames";
import { drawTransform, sourceRect } from "./rotate";

type Ctx2d = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/**
 * Draws the small fill for a box of `ratio` into `ctx` (a canvas of `fillSize(ratio)`): the middle
 * of the photo at R's shape, turned by `rotation`, then the dim. `w` × `h` is the source's own
 * (unturned) size; `scale` maps those pixels into `source` (a decode smaller than the file).
 */
export function paintFill(
  ctx: Ctx2d,
  source: CanvasImageSource,
  w: number,
  h: number,
  ratio: number,
  rotation: Rotation = 0,
  scale = 1,
): void {
  const size = fillSize(ratio);
  const turned = rotation === 90 || rotation === 270;
  const tw = turned ? h : w;
  const th = turned ? w : h;
  const mid = sourceRect(centerCrop(tw, th, ratio), rotation, w, h);
  const s: CropRect = { x: mid.x * scale, y: mid.y * scale, w: mid.w * scale, h: mid.h * scale };
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const t = drawTransform(rotation, size.w, size.h);
  ctx.setTransform(...t.m);
  ctx.drawImage(source, s.x, s.y, s.w, s.h, 0, 0, t.w, t.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = `rgba(0, 0, 0, ${FILL_DIM})`;
  ctx.fillRect(0, 0, size.w, size.h);
}

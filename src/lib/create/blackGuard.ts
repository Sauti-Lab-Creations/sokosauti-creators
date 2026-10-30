// The black-photo guard (create-v3 2.6): some weak GPUs hand back an all-black canvas, which made
// dark blocks on the stage and could post a black photo. A preview or a prepared JPEG is averaged down
// to 16×16 and counted black when no pixel has a channel above 3 (a real night photo still has a
// light somewhere). The caller then redoes the job once on the main thread's software canvas. The
// rule is pure (tests/create/blackGuard.test.ts); the drawing needs a browser canvas.

/** The largest channel value a black photo has. */
export const BLACK_MAX = 3;
/** The guard looks at the photo at this size. */
export const GUARD_SIZE = 16;

/** Whether RGBA pixels are black: every R, G and B at most `max` (alpha is ignored). */
export function isBlack(data: ArrayLike<number>, max = BLACK_MAX): boolean {
  if (data.length < 4) return false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > max || data[i + 1] > max || data[i + 2] > max) return false;
  }
  return true;
}

/** A canvas the guard can read back, on the main thread or in a worker; null without one. */
function smallCanvas(): {
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
} | null {
  if (typeof OffscreenCanvas !== "undefined") {
    const ctx = new OffscreenCanvas(GUARD_SIZE, GUARD_SIZE).getContext("2d", {
      willReadFrequently: true,
    });
    return ctx ? { ctx } : null;
  }
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = GUARD_SIZE;
  c.height = GUARD_SIZE;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  return ctx ? { ctx } : null;
}

/**
 * Whether an encoded image looks black, or only `region` of it (in its pixels). False when it
 * can't tell (no canvas, a decode error): the guard never stops a photo it couldn't look at.
 */
export async function looksBlack(
  blob: Blob,
  region?: { x: number; y: number; w: number; h: number },
): Promise<boolean> {
  if (typeof createImageBitmap === "undefined") return false;
  const canvas = smallCanvas();
  if (!canvas) return false;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const r = region ?? { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
    // Averaged, not sampled: drawn straight to 16 × 16 by default, a photo is read as 256 single
    // pixels that can all miss its one street light, and lowering BLACK_MAX (D4) couldn't help.
    canvas.ctx.imageSmoothingEnabled = true;
    canvas.ctx.imageSmoothingQuality = "high";
    canvas.ctx.drawImage(
      bitmap,
      r.x,
      r.y,
      Math.max(1, r.w),
      Math.max(1, r.h),
      0,
      0,
      GUARD_SIZE,
      GUARD_SIZE,
    );
    return isBlack(canvas.ctx.getImageData(0, 0, GUARD_SIZE, GUARD_SIZE).data);
  } catch {
    return false;
  } finally {
    bitmap?.close();
  }
}

/** A prepared photo that is still black on the software canvas: never posted by mistake. */
export class PhotoBlackError extends Error {
  constructor() {
    super("The prepared photo is black");
    this.name = "PhotoBlackError";
  }
}

export function isPhotoBlack(e: unknown): boolean {
  return (
    e instanceof PhotoBlackError || (e as { name?: unknown } | null)?.name === "PhotoBlackError"
  );
}

// Photos on the phone (spec S3 and 5.3): a stage preview when picked, and at Post a JPEG cropped to
// the frame the creator chose, long edge at most 1440 (a whole photo: enough to cover Home's card
// 1080 px wide, at most 2400; `wholeLongEdge`), quality 0.85. Re-encoding strips EXIF (GPS
// included) and turns a 4 to 8 MB photo into about 300 to 600 KB. The work runs in
// compress.worker.ts and falls back to the main thread when the phone has no OffscreenCanvas.
// GIFs are never baked: they post unchanged (only their first frame is previewed here).
//
// The bake (create-v3 5.10): the photo's rotation, its look and light and the vignette are drawn
// into the JPEG, so the file is what the stage showed (V-1). The look goes through `ctx.filter`
// when BAKE_CTX_FILTER is on and a probe shows the canvas honours it, else (as it ships) through
// the same functions on the CPU (filterCpu.ts).
//
// Nothing is cut unless the creator chooses to crop (owner, 30 Oct 2026): a photo that posts whole
// (`fit: "contain"`, frames.ts `photoFit`) is baked whole at its own shape, with no matte inside the
// file (owner, 1 Nov 2026, "B Instagram 4:5": Home's card fills with it and trims what doesn't fit,
// so black baked into the pixels would show there), on the worker and the main thread alike. A
// photo baked earlier with the old soft fill or a matte keeps it: nothing is re-processed.
import type { Aspect, CropRect, Rotation } from "@/components/create/types";
import { track } from "@/lib/analytics/track";
import { centerCrop, clampCrop, postRatio } from "@/lib/media/frames";
import { PhotoBlackError, looksBlack } from "./blackGuard";
import { applyChain, type FilterOp } from "./filterCpu";
import { blobHeader } from "./imageHeader";
import type { DecodedImage } from "./inspect";
import { cssFilter, whiteUnder } from "./looks";
import { drawTransform, rotatedSize, sourceRect, swapsSides } from "./rotate";

/** The longest edge of a posted photo (a crop, 4:5 or 1:1; a whole photo at least this). */
export const PHOTO_MAX_EDGE = 1440;
/**
 * Home's card at its widest, in device pixels: Instagram's 1080 (a 360 px phone at 3×). A whole
 * photo is baked big enough to cover the card at this width without enlarging (`wholeLongEdge`).
 */
export const HOME_SPAN = 1080;
/** The longest edge of a whole photo: a 9:20 phone photo at 1080 wide (2.6 MP). */
export const WHOLE_MAX_EDGE = 2400;
/** JPEG quality of a posted photo. */
export const PHOTO_QUALITY = 0.85;
/** JPEG quality of the stage preview. */
export const PREVIEW_QUALITY = 0.8;

/** Width over height of the frame for `aspect`; "original" is the photo's own shape, clamped to Home. */
export function aspectRatio(aspect: Aspect, width: number, height: number): number {
  return postRatio(aspect, { width, height });
}

export { centerCrop, clampCrop };

/** Scales a size down (never up) so its long edge is at most `max`. */
export function fitLongEdge(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * The long edge a whole photo (`fit: "contain"`) is baked at: big enough that the file covers Home's
 * card, `HOME_SPAN` wide at `card` (the post's R, the card's shape), without enlarging; at least
 * `base` (1440), at most WHOLE_MAX_EDGE. Home's cover draws a tall photo across the card's full
 * width and a panorama, or a wide carousel slide, across its full height (owner, 1 Nov 2026, "B
 * Instagram 4:5"), so a 1440 long edge left a 9:16 photo 810 px wide, enlarged 1.33× on a 3× phone
 * (9:19.5: 1.62×). 9:16 → 1080 × 1920, 9:19.5 → 1080 × 2340, 9:20 → 1080 × 2400; a 4:1 panorama →
 * 2262 × 566 (the 1.91 card is 565 px tall); a 16:9 slide in a 4:5 carousel → 2400 × 1350; shapes
 * Home shows whole (4:5 to 1.91 alone) stay at 1440. `fitLongEdge` then never enlarges the source.
 */
export function wholeLongEdge(
  width: number,
  height: number,
  card: number,
  base: number = PHOTO_MAX_EDGE,
): number {
  if (!(width > 0 && height > 0 && card > 0)) return base;
  const scale = Math.max(HOME_SPAN / width, HOME_SPAN / card / height);
  const need = Math.ceil(scale * Math.max(width, height) - 1e-9);
  return Math.min(Math.max(base, WHOLE_MAX_EDGE), Math.max(base, need));
}

/** A look to bake: the filter functions (looks.ts `opsFor`) and the vignette's alpha. */
export type BakeLook = { ops: FilterOp[]; vignette: number };

/** A job for the image worker. */
export type ImageJob =
  | {
      op: "preview";
      file: Blob;
      width: number;
      quality: number;
      /** Crop › Rotate: the preview is drawn turned, `width` across after the turn. */
      rotation?: Rotation;
    }
  | {
      op: "compress";
      file: Blob;
      /** Pixels after orientation and `rotation`; null crops to `ratio`, centred. */
      crop: CropRect | null;
      ratio: number;
      /**
       * "contain": the whole photo at its own shape, `crop` unused, no matte (owner, 30 Oct and
       * 1 Nov 2026), sized to cover Home's `ratio` card (`wholeLongEdge`); "cover" (or none): the
       * crop fills the `ratio` box, as before.
       */
      fit?: "cover" | "contain";
      maxEdge: number;
      quality: number;
      rotation?: Rotation;
      /** The post's look and light, or null for none. */
      look?: BakeLook | null;
      /** PNG instead of JPEG: only the pixel-parity harness asks, to compare without JPEG noise. */
      lossless?: boolean;
    };

/** How a look was drawn: the canvas's own filter, or the CPU fallback (none without a look). */
export type FilterPath = "ctx" | "cpu";

/** A finished job: the JPEG, its size, and the source size after orientation (and rotation). */
export type ImageResult = {
  blob: Blob;
  width: number;
  height: number;
  srcWidth: number;
  srcHeight: number;
  filter?: FilterPath;
};

/** Where a job ran: the worker, or the main thread (the fallback, or the software redo). */
export type JobPath = "worker" | "main";

/** The worker's answer to request `id`. `unsupported`: no OffscreenCanvas there, use the main thread. */
export type WorkerReply =
  | ({ id: number; ok: true } & ImageResult)
  | { id: number; ok: false; unsupported?: boolean; name?: string; message?: string };

/** A 2D context on an OffscreenCanvas when there is one, or a document canvas. */
function canvas2d(
  w: number,
  h: number,
  software: boolean,
  readBack = software,
): {
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  encode: (q: number, type?: string) => Promise<Blob>;
} {
  // `willReadFrequently` keeps the canvas in memory on the CPU, away from a GPU that drew black,
  // and makes reading pixels back (the CPU look path) cheap.
  const opts: CanvasRenderingContext2DSettings = readBack ? { willReadFrequently: true } : {};
  if (typeof OffscreenCanvas !== "undefined" && !(software && typeof document !== "undefined")) {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d", opts);
    if (!ctx) throw new Error("No 2D context");
    return {
      ctx,
      encode: (quality, type = "image/jpeg") => canvas.convertToBlob({ type, quality }),
    };
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", opts);
  if (!ctx) throw new Error("No 2D context");
  return {
    ctx,
    encode: (quality, type = "image/jpeg") =>
      new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Encode failed"))), type, quality),
      ),
  };
}

/**
 * D2 (create-v3 0.5): false bakes every look on the CPU path, whatever the probe says. It ships
 * false: in Chromium the `ctx.filter` path missed 11.3's mean of 1 level in 17 of 75 cases (at
 * most 1.17), where the CPU path matches the CSS preview within 1 everywhere
 * (create-v3/looks/measurements.md). True once D2 passes on the phones.
 */
export const BAKE_CTX_FILTER: boolean = false;

/** Whether the probe read back through `brightness(2)` shows the filter ran (red ≥ 190). */
export function probePasses(red: number): boolean {
  return red >= 190;
}

/** The `ctx.filter` probe's answer, per kind of canvas, once per worker or page (5.10). */
const filterProbe: { gpu: boolean | null; software: boolean | null } = {
  gpu: null,
  software: null,
};

/** A path forced over the flag and the probe (the parity harness's second run, and tests). */
let forcedPath: FilterPath | null = null;

/** Forces the look's path, or (null) goes back to the flag and a fresh probe. */
export function setFilterPathForTest(path: FilterPath | null): void {
  forcedPath = path;
  filterProbe.gpu = null;
  filterProbe.software = null;
}

/** The probe's canvas: big enough that a phone makes it the kind of canvas a bake gets. */
const PROBE_SIZE = 256;

/**
 * Whether this kind of canvas honours `ctx.filter`: rgb(100, 100, 100) drawn through
 * brightness(2), on a canvas made the way the bake makes its own (no `willReadFrequently`, so on
 * the GPU where the bake's is), must come back with red at 190 or more. It is read back through a
 * second, CPU canvas. A canvas that ignores it (or throws) gets the CPU path for the session.
 */
export function canvasFilterWorks(software: boolean): boolean {
  const key = software ? "software" : "gpu";
  const known = filterProbe[key];
  if (known !== null) return known;
  let ok = false;
  try {
    const src = canvas2d(PROBE_SIZE, PROBE_SIZE, software);
    src.ctx.fillStyle = "rgb(100, 100, 100)";
    src.ctx.fillRect(0, 0, PROBE_SIZE, PROBE_SIZE);
    const dst = canvas2d(PROBE_SIZE, PROBE_SIZE, software, software);
    dst.ctx.filter = "brightness(2)";
    dst.ctx.drawImage(src.ctx.canvas, 0, 0);
    dst.ctx.filter = "none";
    const back = canvas2d(1, 1, software, true);
    const mid = PROBE_SIZE / 2;
    back.ctx.drawImage(dst.ctx.canvas, mid, mid, 1, 1, 0, 0, 1, 1);
    ok = probePasses(back.ctx.getImageData(0, 0, 1, 1).data[0]);
  } catch {
    ok = false;
  }
  filterProbe[key] = ok;
  return ok;
}

/** How a look is drawn on this kind of canvas: the forced path, else the flag and the probe. */
function lookPath(software: boolean): FilterPath {
  if (forcedPath) return forcedPath;
  return BAKE_CTX_FILTER && canvasFilterWorks(software) ? "ctx" : "cpu";
}

/**
 * The vignette as the stage's CSS overlay draws it: an ellipse through the corners (radii √2 ×
 * half the box), clear to 55 % and `alpha` black at 100 %.
 */
function drawVignette(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  dw: number,
  dh: number,
  alpha: number,
) {
  ctx.save();
  ctx.translate(dw / 2, dh / 2);
  ctx.scale(dw / 2, dh / 2);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2);
  g.addColorStop(0.55, "rgba(0, 0, 0, 0)");
  g.addColorStop(1, `rgba(0, 0, 0, ${alpha})`);
  ctx.fillStyle = g;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

/**
 * Draws part of `source` into a `dw` × `dh` JPEG, turned by `rotation` and through the look, on
 * an OffscreenCanvas when there is one, or on a software (CPU) canvas on the main thread when
 * `software` (the black guard's redo, 2.6). `s` is in the source's own (unturned) pixels and fills
 * the whole JPEG: there is never a matte inside a file.
 */
async function drawJpeg(
  source: CanvasImageSource,
  s: CropRect,
  dw: number,
  dh: number,
  quality: number,
  software = false,
  edit: { rotation?: Rotation; look?: BakeLook | null; lossless?: boolean } = {},
): Promise<{ blob: Blob; filter?: FilterPath }> {
  const ops = edit.look?.ops ?? [];
  const viaCtx = ops.length > 0 && lookPath(software) === "ctx";
  const viaCpu = ops.length > 0 && !viaCtx;
  const { ctx, encode } = canvas2d(dw, dh, software, software || viaCpu);
  // Averaged when it shrinks the photo, as the stage's <img> is: the default samples single
  // pixels, which aliases a whole 50 MP decode drawn at 1440.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // JPEG has no transparency: a transparent PNG gets a white background, not black, filtered
  // like the photo so it matches the preview (on the CPU path the chain filters it below).
  const [r, g, b] = viaCtx ? whiteUnder(ops) : [255, 255, 255];
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fillRect(0, 0, dw, dh);
  if (viaCtx) ctx.filter = cssFilter(ops);
  const t = drawTransform(edit.rotation, dw, dh);
  ctx.setTransform(t.m[0], t.m[1], t.m[2], t.m[3], t.m[4], t.m[5]);
  ctx.drawImage(source, s.x, s.y, s.w, s.h, 0, 0, t.w, t.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.filter = "none";
  if (viaCpu) {
    // The look on the CPU: every pixel of the JPEG is the photo's.
    const img = ctx.getImageData(0, 0, dw, dh);
    applyChain(img.data, ops);
    ctx.putImageData(img, 0, 0);
  }
  const vignette = edit.look?.vignette ?? 0;
  if (vignette > 0) drawVignette(ctx, dw, dh, vignette);
  const blob = await encode(quality, edit.lossless ? "image/png" : "image/jpeg");
  return viaCtx ? { blob, filter: "ctx" } : viaCpu ? { blob, filter: "cpu" } : { blob };
}

/** The resized decode (2.7) failed once on this phone: every decode after it is whole (D3). */
let resizeBroken = false;

/**
 * Whether a bw × bh bitmap is the W × H photo at some scale, each side rounded to a pixel: a
 * resized decode, or a whole one the phone made smaller.
 */
export function sameShape(bw: number, bh: number, W: number, H: number): boolean {
  return W > 0 && H > 0 && bw > 0 && bh > 0 && Math.abs(bw * H - bh * W) <= W + H;
}

/**
 * Decodes with EXIF orientation applied, at `w` × `h` (the oriented size) when asked, else whole.
 * A resized decode the phone doesn't honour (its size isn't what was asked: a phone that resizes
 * before turning the photo) is dropped for the whole decode, for the rest of the session.
 */
async function decode(file: Blob, size: { w: number; h: number } | null): Promise<ImageBitmap> {
  if (size && !resizeBroken) {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
        resizeWidth: size.w,
        resizeHeight: size.h,
        resizeQuality: "high",
      });
      if (bitmap.width === size.w && bitmap.height === size.h) return bitmap;
      bitmap.close();
      resizeBroken = true;
    } catch {
      resizeBroken = true;
    }
  }
  return await createImageBitmap(file, { imageOrientation: "from-image" });
}

/**
 * Runs one image job where it is called (the worker, or the main thread as a fallback): decodes
 * with EXIF orientation applied, crops, scales and encodes a JPEG, then frees the bitmap. The
 * header's size lets a preview decode straight at its width (2.7), which hands the canvas a small,
 * well filtered bitmap. A photo at Post is decoded whole: Chromium's resized decode decodes the
 * whole photo first and then scales it, so it costs more memory and time, never less (measured on
 * a 50 MP JPEG). A header it can't read decodes the whole photo, as before.
 */
export async function runImageJob(
  job: ImageJob,
  opts: { software?: boolean } = {},
): Promise<ImageResult> {
  const header = await blobHeader(job.file);
  const W = header?.width ?? 0;
  const H = header?.height ?? 0;
  const rotation = job.rotation ?? 0;
  const turned = swapsSides(rotation);
  let want: { w: number; h: number } | null = null;
  // The preview's width is across the turned photo: its height before the turn at 90° and 270°.
  const across = turned ? H : W;
  if (header && job.op === "preview" && job.width < across) {
    const w = Math.max(1, Math.round(job.width));
    const h = Math.max(1, Math.round(((turned ? W : H) * job.width) / across));
    want = turned ? { w: h, h: w } : { w, h };
  }
  const bitmap = await decode(job.file, want);
  try {
    const bw = bitmap.width;
    const bh = bitmap.height;
    // The source's own size is the header's whenever the bitmap has its shape: a resized preview,
    // or a whole decode the phone capped (Android decodes at most RAM / 25 bytes: 3 MP on a 1 GB
    // phone). The creator framed the header's pixels, which the preview reports, so the crop is
    // scaled into the bitmap. Without a header, or in a shape it didn't predict, the bitmap's.
    const asHeader = header !== null && sameShape(bw, bh, W, H);
    const sw = asHeader ? W : bw;
    const sh = asHeader ? H : bh;
    // Everything the creator framed is in turned pixels.
    const turnedSrc = rotatedSize(sw, sh, rotation);
    if (job.op === "preview") {
      // Scaled to `width` across (never up), whatever the photo's shape.
      const wide = turned ? bh : bw;
      const scale = Math.min(1, job.width / Math.max(wide, 1));
      const out = rotatedSize(
        Math.max(1, Math.round(bw * scale)),
        Math.max(1, Math.round(bh * scale)),
        rotation,
      );
      const { blob } = await drawJpeg(
        bitmap,
        { x: 0, y: 0, w: bw, h: bh },
        out.width,
        out.height,
        job.quality,
        opts.software,
        { rotation },
      );
      return {
        blob,
        width: out.width,
        height: out.height,
        srcWidth: turnedSrc.width,
        srcHeight: turnedSrc.height,
      };
    }
    const tw = turnedSrc.width;
    const th = turnedSrc.height;
    const k = bw / sw;
    if (job.fit === "contain") {
      // The whole photo at its own shape (after the turn): nothing is cut and nothing is added, so
      // Home's card fills with the photo itself (owner, 1 Nov 2026), sized to cover that card
      // (R, `job.ratio`) at 1080 px wide without enlarging, 2400 at most (`wholeLongEdge`).
      const out = fitLongEdge(tw, th, wholeLongEdge(tw, th, job.ratio, job.maxEdge));
      const { blob, filter } = await drawJpeg(
        bitmap,
        { x: 0, y: 0, w: bw, h: bh },
        out.width,
        out.height,
        job.quality,
        opts.software,
        { rotation, look: job.look, lossless: job.lossless },
      );
      return {
        blob,
        width: out.width,
        height: out.height,
        srcWidth: tw,
        srcHeight: th,
        ...(filter ? { filter } : {}),
      };
    }
    // The crop is in turned pixels at the source's size: back to the file's own pixels, then to a
    // smaller decode's scale.
    const framed = clampCrop(job.crop ?? centerCrop(tw, th, job.ratio), tw, th);
    const full = sourceRect(framed, rotation, sw, sh);
    const crop =
      k === 1
        ? full
        : clampCrop({ x: full.x * k, y: full.y * k, w: full.w * k, h: full.h * k }, bw, bh);
    const out = fitLongEdge(framed.w, framed.h, job.maxEdge);
    const { blob, filter } = await drawJpeg(
      bitmap,
      crop,
      out.width,
      out.height,
      job.quality,
      opts.software,
      { rotation, look: job.look, lossless: job.lossless },
    );
    return {
      blob,
      width: out.width,
      height: out.height,
      srcWidth: tw,
      srcHeight: th,
      ...(filter ? { filter } : {}),
    };
  } finally {
    bitmap.close();
  }
}

/** The worker's self-test pattern (2.5): red, green, blue and white. */
export const SELF_TEST_PIXELS: ReadonlyArray<readonly [number, number, number]> = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 255],
];

/** Whether 2×2 RGBA pixels read back within 16 levels of the pattern on every channel. */
export function selfTestPasses(data: ArrayLike<number>): boolean {
  if (data.length < 16) return false;
  return SELF_TEST_PIXELS.every((px, i) => px.every((v, c) => Math.abs(data[i * 4 + c] - v) <= 16));
}

/**
 * The worker's first job of a session (2.5): draws the 2×2 pattern on an OffscreenCanvas, encodes
 * it as PNG, decodes it and reads it back. A weak GPU that hands back black (or anything 16 levels
 * off) fails it, and every photo then goes to the main thread before any is shown.
 */
export async function selfTest(): Promise<boolean> {
  const c = new OffscreenCanvas(2, 2);
  const ctx = c.getContext("2d");
  if (!ctx) return false;
  SELF_TEST_PIXELS.forEach(([r, g, b], i) => {
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    ctx.fillRect(i % 2, Math.floor(i / 2), 1, 1);
  });
  const png = await c.convertToBlob({ type: "image/png" });
  const bitmap = await createImageBitmap(png);
  try {
    const back = new OffscreenCanvas(2, 2).getContext("2d", { willReadFrequently: true });
    if (!back) return false;
    back.drawImage(bitmap, 0, 0);
    return selfTestPasses(back.getImageData(0, 0, 2, 2).data);
  } finally {
    bitmap.close();
  }
}

type Pending = {
  resolve: (r: ImageResult & { path: JobPath }) => void;
  reject: (e: unknown) => void;
  job: ImageJob;
};

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, Pending>();

/** An Error carrying the decoder's name (NotReadableError, EncodingError, ...). */
function namedError(name: string | undefined, message: string | undefined): Error {
  const e = new Error(message || "Image job failed");
  if (name) e.name = name;
  return e;
}

function fallBack(p: Pending) {
  runImageJob(p.job).then((r) => p.resolve({ ...r, path: "main" }), p.reject);
}

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./compress.worker.ts", import.meta.url), { type: "module" });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<WorkerReply>) => {
    const r = e.data;
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if (r.ok) {
      const { blob, width, height, srcWidth, srcHeight, filter } = r;
      p.resolve({
        blob,
        width,
        height,
        srcWidth,
        srcHeight,
        ...(filter ? { filter } : {}),
        path: "worker",
      });
    } else if (r.unsupported) {
      // No OffscreenCanvas there, or its self-test failed (2.5): the main thread from now on.
      workerBroken = true;
      fallBack(p);
    } else {
      p.reject(namedError(r.name, r.message));
    }
  };
  worker.onerror = () => {
    // The worker itself failed (it couldn't load): finish everything on the main thread.
    workerBroken = true;
    worker?.terminate();
    worker = null;
    const waiting = [...pending.values()];
    pending.clear();
    waiting.forEach(fallBack);
  };
  return worker;
}

/** Runs a job in the worker, or on the main thread when the worker can't, and says where. */
export function imageJob(job: ImageJob): Promise<ImageResult & { path: JobPath }> {
  const w = getWorker();
  if (!w) return runImageJob(job).then((r) => ({ ...r, path: "main" as const }));
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, job });
    w.postMessage({ id, job });
  });
}

/** The width of the preview the stage's frame is checked on (2.6); the guard reads it at 16 × 16. */
const FRAME_CHECK_WIDTH = 256;

/**
 * Whether the creator's frame looked black on the stage: the photo's preview, made on the software
 * canvas, cut to the crop. A prepared photo is only its crop, which can be all night sky in a photo
 * whose preview had light at its edges.
 */
async function frameLooksBlack(job: Extract<ImageJob, { op: "compress" }>): Promise<boolean> {
  const preview = await runImageJob(
    {
      op: "preview",
      file: job.file,
      width: FRAME_CHECK_WIDTH,
      quality: PREVIEW_QUALITY,
      rotation: job.rotation,
    },
    { software: true },
  );
  const tw = preview.srcWidth;
  const th = preview.srcHeight;
  // A whole photo's frame is all of it.
  const framed =
    job.fit === "contain"
      ? { x: 0, y: 0, w: tw, h: th }
      : clampCrop(job.crop ?? centerCrop(tw, th, job.ratio), tw, th);
  const s = preview.width / Math.max(tw, 1);
  return looksBlack(preview.blob, {
    x: framed.x * s,
    y: framed.y * s,
    w: framed.w * s,
    h: framed.h * s,
  });
}

/**
 * The black guard (2.6) on a job's output. A black JPEG is made again once on the main thread's
 * software canvas. When that one isn't black, the worker drew black (a weak GPU) and is left for
 * the session. When it is black too, the photo really is that dark: a preview says so with a note.
 * A prepared photo goes as made when the stage's frame was black as well, or when a look took a
 * very dark frame to black, as the stage showed it; only a frame the stage showed with light in it
 * fails (`black`).
 */
async function guarded(
  job: ImageJob,
  first: ImageResult & { path: JobPath },
): Promise<{ result: ImageResult & { path: JobPath }; black: boolean }> {
  if (!(await looksBlack(first.blob))) return { result: first, black: false };
  if (job.op === "compress" && job.look && (job.look.ops.length > 0 || job.look.vignette > 0)) {
    const plain = await imageJob({ ...job, look: null });
    if (!(await looksBlack(plain.blob))) return { result: first, black: false };
  }
  const again = { ...(await runImageJob(job, { software: true })), path: "main" as const };
  if (!(await looksBlack(again.blob))) {
    if (first.path === "worker") workerBroken = true;
    return { result: again, black: false };
  }
  if (job.op === "preview") return { result: again, black: true };
  return { result: again, black: !(await frameLooksBlack(job)) };
}

/**
 * Decodes a picked photo for the stage: its oriented size, and a JPEG `width` wide (S3). A preview
 * still black after the software redo is shown with a note (`black`), never as a blank block.
 * `rotation` (Crop › Rotate) turns it, and the size returned is the turned one. A GIF's preview
 * (its first frame) skips the guard: a GIF posts as it is, and a fade-in starts on black.
 */
export async function decodePreview(
  file: Blob,
  width: number,
  rotation: Rotation = 0,
  opts: { gif?: boolean } = {},
): Promise<DecodedImage> {
  const job: ImageJob = { op: "preview", file, width, quality: PREVIEW_QUALITY, rotation };
  const first = await imageJob(job);
  const { result, black } = opts.gif ? { result: first, black: false } : await guarded(job, first);
  if (result !== first) track("preview_black", { path: first.path });
  track("preview_made", { path: result.path });
  return { width: result.srcWidth, height: result.srcHeight, preview: result.blob, black };
}

/**
 * The photo as posted: cropped to the creator's frame (or centred at `ratio`), 1440 max, or with
 * `fit: "contain"` whole at its own shape, no matte, covering Home's `ratio` card 1080 px wide
 * (2400 max); turned, with its look and light, JPEG 0.85. A black output is made again on the software canvas; still black where the stage
 * showed the frame with light in it, it fails (PhotoBlackError), so a black photo is never posted
 * by mistake.
 */
export async function compressPhoto(
  file: Blob,
  crop: CropRect | null,
  ratio: number,
  opts: {
    black?: boolean;
    rotation?: Rotation;
    look?: BakeLook | null;
    fit?: "cover" | "contain";
  } = {},
): Promise<ImageResult> {
  const contain = opts.fit === "contain";
  const job: ImageJob = {
    op: "compress",
    file,
    crop: contain ? null : crop,
    ratio,
    ...(contain ? { fit: "contain" as const } : {}),
    maxEdge: PHOTO_MAX_EDGE,
    quality: PHOTO_QUALITY,
    rotation: opts.rotation ?? 0,
    look: opts.look ?? null,
  };
  const first = await imageJob(job);
  // The creator saw a black preview and posted it anyway: it goes as it is.
  if (opts.black) return first;
  const { result, black } = await guarded(job, first);
  if (black) throw new PhotoBlackError();
  return result;
}

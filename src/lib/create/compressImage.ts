// Photos on the phone (spec S3 and 5.3): a stage preview when picked, and at Post a JPEG cropped to
// the frame the creator chose, long edge at most 1440, quality 0.85. Re-encoding strips EXIF (GPS
// included) and turns a 4 to 8 MB photo into about 300 to 600 KB. The work runs in
// compress.worker.ts and falls back to the main thread when the phone has no OffscreenCanvas.
// GIFs never come here: they post unchanged.
import type { Aspect, CropRect } from "@/components/create/types";
import { track } from "@/lib/analytics/track";
import { centerCrop, clampCrop, postRatio } from "@/lib/media/frames";
import { PhotoBlackError, looksBlack } from "./blackGuard";
import { blobHeader } from "./imageHeader";
import type { DecodedImage } from "./inspect";

/** The longest edge of a posted photo. */
export const PHOTO_MAX_EDGE = 1440;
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

/** A job for the image worker. */
export type ImageJob =
  | { op: "preview"; file: Blob; width: number; quality: number }
  | {
      op: "compress";
      file: Blob;
      /** Source pixels after orientation; null crops to `ratio`, centred. */
      crop: CropRect | null;
      ratio: number;
      maxEdge: number;
      quality: number;
    };

/** A finished job: the JPEG, its size, and the source size after orientation. */
export type ImageResult = {
  blob: Blob;
  width: number;
  height: number;
  srcWidth: number;
  srcHeight: number;
};

/** Where a job ran: the worker, or the main thread (the fallback, or the software redo). */
export type JobPath = "worker" | "main";

/** The worker's answer to request `id`. `unsupported`: no OffscreenCanvas there, use the main thread. */
export type WorkerReply =
  | ({ id: number; ok: true } & ImageResult)
  | { id: number; ok: false; unsupported?: boolean; name?: string; message?: string };

/** Photos over this many pixels are decoded smaller at Post (2.7). */
export const BIG_PHOTO_PX = 16_000_000;
/** ...with their long edge at this size: about 64 MB decoded instead of 200 MB for 50 MP. */
export const BIG_PHOTO_DECODE_EDGE = 4096;

/** A 2D context on an OffscreenCanvas when there is one, or a document canvas. */
function canvas2d(
  w: number,
  h: number,
  software: boolean,
): {
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  encode: (q: number) => Promise<Blob>;
} {
  // `willReadFrequently` keeps the canvas in memory on the CPU, away from a GPU that drew black.
  const opts: CanvasRenderingContext2DSettings = software ? { willReadFrequently: true } : {};
  if (typeof OffscreenCanvas !== "undefined" && !(software && typeof document !== "undefined")) {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d", opts);
    if (!ctx) throw new Error("No 2D context");
    return { ctx, encode: (quality) => canvas.convertToBlob({ type: "image/jpeg", quality }) };
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", opts);
  if (!ctx) throw new Error("No 2D context");
  return {
    ctx,
    encode: (quality) =>
      new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Encode failed"))),
          "image/jpeg",
          quality,
        ),
      ),
  };
}

/**
 * Draws part of `source` into a `dw` × `dh` JPEG, on an OffscreenCanvas when there is one, or on
 * a software (CPU) canvas on the main thread when `software` (the black guard's redo, 2.6).
 */
async function drawJpeg(
  source: CanvasImageSource,
  s: CropRect,
  dw: number,
  dh: number,
  quality: number,
  software = false,
): Promise<Blob> {
  const { ctx, encode } = canvas2d(dw, dh, software);
  // JPEG has no transparency: a transparent PNG gets a white background, not black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(source, s.x, s.y, s.w, s.h, 0, 0, dw, dh);
  return await encode(quality);
}

/** The resized decode (2.7) failed once on this phone: every decode after it is whole (D3). */
let resizeBroken = false;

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
 * header's size lets a preview decode straight at its width, and a photo over 16 MP decode at a
 * 4096 px long edge (2.7); a header it can't read decodes the whole photo, as before.
 */
export async function runImageJob(
  job: ImageJob,
  opts: { software?: boolean } = {},
): Promise<ImageResult> {
  const header = await blobHeader(job.file);
  const W = header?.width ?? 0;
  const H = header?.height ?? 0;
  let want: { w: number; h: number } | null = null;
  if (header && job.op === "preview" && job.width < W) {
    want = {
      w: Math.max(1, Math.round(job.width)),
      h: Math.max(1, Math.round((H * job.width) / W)),
    };
  } else if (header && job.op === "compress" && W * H > BIG_PHOTO_PX) {
    const s = Math.min(1, BIG_PHOTO_DECODE_EDGE / Math.max(W, H));
    if (s < 1) want = { w: Math.max(1, Math.round(W * s)), h: Math.max(1, Math.round(H * s)) };
  }
  const bitmap = await decode(job.file, want);
  try {
    const bw = bitmap.width;
    const bh = bitmap.height;
    // The source's own size: the header's when the decode came back at the size asked, else the
    // bitmap's (a whole decode).
    const scaled = want !== null && bw === want.w && bh === want.h && (bw !== W || bh !== H);
    const sw = scaled ? W : bw;
    const sh = scaled ? H : bh;
    if (job.op === "preview") {
      // Scaled to `width` across (never up), whatever the photo's shape.
      const scale = Math.min(1, job.width / Math.max(bw, 1));
      const w = Math.max(1, Math.round(bw * scale));
      const h = Math.max(1, Math.round(bh * scale));
      const blob = await drawJpeg(
        bitmap,
        { x: 0, y: 0, w: bw, h: bh },
        w,
        h,
        job.quality,
        opts.software,
      );
      return { blob, width: w, height: h, srcWidth: sw, srcHeight: sh };
    }
    // The crop is in the source's pixels; a smaller decode takes it at its own scale.
    const full = clampCrop(job.crop ?? centerCrop(sw, sh, job.ratio), sw, sh);
    const k = bw / sw;
    const crop =
      k === 1
        ? full
        : clampCrop({ x: full.x * k, y: full.y * k, w: full.w * k, h: full.h * k }, bw, bh);
    const out = fitLongEdge(crop.w, crop.h, job.maxEdge);
    const blob = await drawJpeg(bitmap, crop, out.width, out.height, job.quality, opts.software);
    return { blob, width: out.width, height: out.height, srcWidth: sw, srcHeight: sh };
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
      const { blob, width, height, srcWidth, srcHeight } = r;
      p.resolve({ blob, width, height, srcWidth, srcHeight, path: "worker" });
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

/**
 * The black guard (2.6) on a job's output: a black JPEG is made again once on the main thread's
 * software canvas, and the worker is left for the session (it may be a GPU drawing black).
 */
async function guarded(
  job: ImageJob,
  first: ImageResult & { path: JobPath },
): Promise<{ result: ImageResult & { path: JobPath }; black: boolean }> {
  if (!(await looksBlack(first.blob))) return { result: first, black: false };
  workerBroken = true;
  const again = { ...(await runImageJob(job, { software: true })), path: "main" as const };
  return { result: again, black: await looksBlack(again.blob) };
}

/**
 * Decodes a picked photo for the stage: its oriented size, and a JPEG `width` wide (S3). A preview
 * still black after the software redo is shown with a note (`black`), never as a blank block.
 */
export async function decodePreview(file: Blob, width: number): Promise<DecodedImage> {
  const job: ImageJob = { op: "preview", file, width, quality: PREVIEW_QUALITY };
  const first = await imageJob(job);
  const { result, black } = await guarded(job, first);
  if (result !== first) track("preview_black", { path: first.path });
  track("preview_made", { path: result.path });
  return { width: result.srcWidth, height: result.srcHeight, preview: result.blob, black };
}

/**
 * The photo as posted: cropped to the creator's frame (or centred at `ratio`), 1440 max, JPEG 0.85.
 * A black output from a photo whose preview wasn't black is made again on the software canvas;
 * still black, it fails (PhotoBlackError), so a black photo is never posted by mistake.
 */
export async function compressPhoto(
  file: Blob,
  crop: CropRect | null,
  ratio: number,
  opts: { black?: boolean } = {},
): Promise<ImageResult> {
  const job: ImageJob = {
    op: "compress",
    file,
    crop,
    ratio,
    maxEdge: PHOTO_MAX_EDGE,
    quality: PHOTO_QUALITY,
  };
  const first = await imageJob(job);
  // The creator saw a black preview and posted it anyway: it goes as it is.
  if (opts.black) return first;
  const { result, black } = await guarded(job, first);
  if (black) throw new PhotoBlackError();
  return result;
}

// Photos on the phone (spec S3 and 5.3): a stage preview when picked, and at Post a JPEG cropped to
// the frame the creator chose, long edge at most 1440, quality 0.85. Re-encoding strips EXIF (GPS
// included) and turns a 4 to 8 MB photo into about 300 to 600 KB. The work runs in
// compress.worker.ts and falls back to the main thread when the phone has no OffscreenCanvas.
// GIFs never come here: they post unchanged.
import type { Aspect, CropRect } from "@/components/create/types";
import { clampFeedRatio } from "@/lib/media/feedRatio";
import type { DecodedImage } from "./inspect";

/** The longest edge of a posted photo. */
export const PHOTO_MAX_EDGE = 1440;
/** JPEG quality of a posted photo. */
export const PHOTO_QUALITY = 0.85;
/** JPEG quality of the stage preview. */
export const PREVIEW_QUALITY = 0.8;

/** Width over height of the frame for `aspect`; "original" is the photo's own shape, clamped to the feed. */
export function aspectRatio(aspect: Aspect, width: number, height: number): number {
  if (aspect === "4:5") return 4 / 5;
  if (aspect === "1:1") return 1;
  return width > 0 && height > 0 ? clampFeedRatio(width / height) : 4 / 5;
}

/** The largest crop of `ratio` centred in a `width` × `height` image: the default framing. */
export function centerCrop(width: number, height: number, ratio: number): CropRect {
  if (width <= 0 || height <= 0) return { x: 0, y: 0, w: width, h: height };
  let w = width;
  let h = width / ratio;
  if (h > height) {
    h = height;
    w = height * ratio;
  }
  w = Math.round(w);
  h = Math.round(h);
  return { x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h };
}

/** Keeps a crop inside the image, at least 1 px each way. */
export function clampCrop(c: CropRect, width: number, height: number): CropRect {
  const w = Math.max(1, Math.min(Math.round(c.w), width));
  const h = Math.max(1, Math.min(Math.round(c.h), height));
  const x = Math.max(0, Math.min(Math.round(c.x), width - w));
  const y = Math.max(0, Math.min(Math.round(c.y), height - h));
  return { x, y, w, h };
}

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

/** The worker's answer to request `id`. `unsupported`: no OffscreenCanvas there, use the main thread. */
export type WorkerReply =
  | ({ id: number; ok: true } & ImageResult)
  | { id: number; ok: false; unsupported?: boolean; name?: string; message?: string };

/** Draws part of `source` into a `dw` × `dh` JPEG, on an OffscreenCanvas when there is one. */
async function drawJpeg(
  source: CanvasImageSource,
  s: CropRect,
  dw: number,
  dh: number,
  quality: number,
): Promise<Blob> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(dw, dh);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2D context");
    // JPEG has no transparency: a transparent PNG gets a white background, not black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(source, s.x, s.y, s.w, s.h, 0, 0, dw, dh);
    return await canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  const canvas = document.createElement("canvas");
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D context");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(source, s.x, s.y, s.w, s.h, 0, 0, dw, dh);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Encode failed"))),
      "image/jpeg",
      quality,
    ),
  );
}

/**
 * Runs one image job where it is called (the worker, or the main thread as a fallback): decodes
 * with EXIF orientation applied, crops, scales and encodes a JPEG, then frees the bitmap.
 */
export async function runImageJob(job: ImageJob): Promise<ImageResult> {
  const bitmap = await createImageBitmap(job.file, { imageOrientation: "from-image" });
  try {
    const sw = bitmap.width;
    const sh = bitmap.height;
    if (job.op === "preview") {
      // Scaled to `width` across (never up), whatever the photo's shape.
      const scale = Math.min(1, job.width / Math.max(sw, 1));
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));
      const blob = await drawJpeg(bitmap, { x: 0, y: 0, w: sw, h: sh }, w, h, job.quality);
      return { blob, width: w, height: h, srcWidth: sw, srcHeight: sh };
    }
    const crop = clampCrop(job.crop ?? centerCrop(sw, sh, job.ratio), sw, sh);
    const size = fitLongEdge(crop.w, crop.h, job.maxEdge);
    const blob = await drawJpeg(bitmap, crop, size.width, size.height, job.quality);
    return { blob, width: size.width, height: size.height, srcWidth: sw, srcHeight: sh };
  } finally {
    bitmap.close();
  }
}

type Pending = { resolve: (r: ImageResult) => void; reject: (e: unknown) => void; job: ImageJob };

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
  runImageJob(p.job).then(p.resolve, p.reject);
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
      p.resolve({ blob, width, height, srcWidth, srcHeight });
    } else if (r.unsupported) {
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

/** Runs a job in the worker, or on the main thread when the worker can't. */
export function imageJob(job: ImageJob): Promise<ImageResult> {
  const w = getWorker();
  if (!w) return runImageJob(job);
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, job });
    w.postMessage({ id, job });
  });
}

/** Decodes a picked photo for the stage: its oriented size, and a JPEG `width` wide (S3). */
export async function decodePreview(file: Blob, width: number): Promise<DecodedImage> {
  const r = await imageJob({ op: "preview", file, width, quality: PREVIEW_QUALITY });
  return { width: r.srcWidth, height: r.srcHeight, preview: r.blob };
}

/** The photo as posted: cropped to the creator's frame (or centred at `ratio`), 1440 max, JPEG 0.85. */
export async function compressPhoto(
  file: Blob,
  crop: CropRect | null,
  ratio: number,
): Promise<ImageResult> {
  return imageJob({
    op: "compress",
    file,
    crop,
    ratio,
    maxEdge: PHOTO_MAX_EDGE,
    quality: PHOTO_QUALITY,
  });
}

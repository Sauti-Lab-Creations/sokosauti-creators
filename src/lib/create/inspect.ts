// Reading what the creator picked (spec S3 and 4.1): each file is classified by its first 64 bytes,
// its MIME type and its extension, then photos are decoded for the stage and videos read by a
// metadata-only <video>. The browser work sits behind `InspectEnv`, so the rules run in node tests
// (tests/create/inspect.test.ts); `browserInspectEnv()` is the real one.
import type { PickedMedia, Rejection } from "@/components/create/types";
import { MAX_GIF_BYTES, MAX_VIDEO_BYTES } from "@/lib/media/limits";
import { SNIFF_BYTES, is3gp, isAvi, isMatroska, sniffMime } from "@/lib/media/sniff";
import { MIN_VIDEO_SECONDS } from "./inferType";
import { decodePreview } from "./compressImage";

/** What a file is, from its bytes, type and name (4.1). */
export type FileClass =
  | { cls: "image"; mime: string }
  | { cls: "video"; mime: string }
  /** Unknown bytes but an image/* type: it is a photo only if the phone can decode it. */
  | { cls: "probeImage" }
  | { cls: "rejected"; reason: "format"; ext: "3GP" | "MKV" | "AVI" }
  | { cls: "rejected"; reason: "unknown" };

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];

/** The lowercase extension of a file name, without the dot ("" when there is none). */
export function extOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * Classifies a file (4.1). Formats we can't post (3GP and 3G2, Matroska, AVI) are rejected by their
 * bytes or their extension, before the sniffer: an MKV sniffs as WebM.
 */
export function classify(head: Uint8Array, name: string, type: string): FileClass {
  const ext = extOf(name);
  if (is3gp(head) || ext === "3gp" || ext === "3g2") {
    return { cls: "rejected", reason: "format", ext: "3GP" };
  }
  if (isMatroska(head) || ext === "mkv") return { cls: "rejected", reason: "format", ext: "MKV" };
  if (isAvi(head) || ext === "avi") return { cls: "rejected", reason: "format", ext: "AVI" };
  const sniffed = sniffMime(head);
  if (sniffed && IMAGE_TYPES.includes(sniffed)) return { cls: "image", mime: sniffed };
  if (sniffed && VIDEO_TYPES.includes(sniffed)) return { cls: "video", mime: sniffed };
  if (type.startsWith("image/")) return { cls: "probeImage" };
  return { cls: "rejected", reason: "unknown" };
}

/** What a metadata-only <video> learned about a clip. */
export type VideoProbe = {
  /** Seconds, or null when it couldn't be read in time. */
  duration: number | null;
  width: number;
  height: number;
  /** False when the phone can't decode the frames (videoWidth stayed 0, e.g. HEVC). */
  previewable: boolean;
};

/**
 * A decoded photo: its size after orientation and a stage preview JPEG. `black`: the preview is
 * still black after the guard's software redo (create-v3 2.6).
 */
export type DecodedImage = {
  width: number;
  height: number;
  preview: Blob | null;
  black?: boolean;
};

/** The browser work inspect needs. Each may throw; a throw is a rejection, never a crash. */
export interface InspectEnv {
  /** The first `n` bytes (a NotReadableError when a content-URI handle went stale). */
  readHead(file: File, n: number): Promise<Uint8Array>;
  /**
   * Decodes a photo (EXIF orientation applied) and makes a preview `resizeWidth` wide. A GIF's
   * first frame skips the black guard (it posts as it is).
   */
  decodeImage(file: File, resizeWidth: number, opts?: { gif?: boolean }): Promise<DecodedImage>;
  /** Reads a video's duration and size (6 s cap; see `probeVideo`). */
  probeVideo(file: File): Promise<VideoProbe>;
  /** URL.createObjectURL. */
  objectUrl(blob: Blob): string;
}

/** One picked file after inspection: usable media, or the reason it can't be used. */
export type Inspected =
  | { ok: true; media: PickedMedia }
  | { ok: false; rejection: Rejection; name: string };

let seq = 0;
const nextKey = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;

const isNotReadable = (e: unknown) =>
  !!e && typeof e === "object" && (e as { name?: unknown }).name === "NotReadableError";

/**
 * Inspects one file (4.1 and 4.5): unreadable or empty, unsupported format, too large, a HEIC or
 * photo the phone can't decode, a GIF over 8 MB, a video under 1 second. `previewWidth` is twice the
 * stage width, the size photos are decoded at for display.
 */
export async function inspectFile(
  file: File,
  env: InspectEnv,
  previewWidth: number,
): Promise<Inspected> {
  const reject = (rejection: Rejection): Inspected => ({ ok: false, rejection, name: file.name });
  if (file.size === 0) return reject({ reason: "unreadable" });
  let head: Uint8Array;
  try {
    head = await env.readHead(file, SNIFF_BYTES);
  } catch {
    // A content-URI handle that went stale (NotReadableError) or any other failed read.
    return reject({ reason: "unreadable" });
  }
  const c = classify(head, file.name, file.type);
  if (c.cls === "rejected") {
    return reject(c.reason === "format" ? { reason: "format", ext: c.ext } : { reason: "unknown" });
  }

  if (c.cls === "video") {
    if (file.size > MAX_VIDEO_BYTES) return reject({ reason: "bigVideo", bytes: file.size });
    let probe: VideoProbe;
    try {
      probe = await env.probeVideo(file);
    } catch {
      probe = { duration: null, width: 0, height: 0, previewable: false };
    }
    if (probe.duration !== null && probe.duration < MIN_VIDEO_SECONDS) {
      return reject({ reason: "short" });
    }
    return {
      ok: true,
      media: {
        type: "video",
        key: nextKey(),
        file,
        mime: c.mime,
        bytes: file.size,
        width: probe.width,
        height: probe.height,
        duration: probe.duration,
        previewable: probe.previewable,
        url: env.objectUrl(file),
      },
    };
  }

  const gif = c.cls === "image" && c.mime === "image/gif";
  if (gif && file.size > MAX_GIF_BYTES) return reject({ reason: "gif" });
  let decoded: DecodedImage;
  try {
    decoded = await env.decodeImage(file, previewWidth, { gif });
  } catch (e) {
    if (isNotReadable(e)) return reject({ reason: "unreadable" });
    if (c.cls === "probeImage") return reject({ reason: "unknown" });
    return reject({ reason: c.mime === "image/heic" ? "heic" : "bigPhoto" });
  }
  return {
    ok: true,
    media: {
      type: "photo",
      key: nextKey(),
      file,
      // A photo the sniffer didn't know but the phone decoded is re-encoded to JPEG anyway.
      mime: c.cls === "image" ? c.mime : "image/jpeg",
      bytes: file.size,
      width: decoded.width,
      height: decoded.height,
      previewUrl: decoded.preview ? env.objectUrl(decoded.preview) : null,
      gif,
      ...(decoded.black ? { black: true } : {}),
    },
  };
}

/** Inspects every picked file, one at a time (a 2 GB phone can't decode ten photos at once). */
export async function inspectFiles(
  files: File[],
  env: InspectEnv,
  previewWidth: number,
): Promise<Inspected[]> {
  const out: Inspected[] = [];
  for (const f of files) out.push(await inspectFile(f, env, previewWidth));
  return out;
}

/** How long a metadata read may take before the video is treated as unknown length (S3). */
export const PROBE_TIMEOUT_MS = 6000;
/** How long to wait for a real duration when the browser reports Infinity (some WebM files). */
export const INFINITE_DURATION_WAIT_MS = 3000;
/** How long after loadedmetadata a 0 width means the phone can't decode the frames. */
export const NO_FRAMES_WAIT_MS = 4000;

/**
 * Reads a video's duration and size with one `<video preload="metadata" muted playsInline>`.
 * Infinity (some WebM) seeks to 1e9 and waits up to 3 s for `durationchange`. After 6 s the length
 * is unknown. A width still 0 four seconds after `loadedmetadata` means no preview on this phone.
 */
export function probeVideo(file: File): Promise<VideoProbe> {
  return new Promise((resolve) => {
    const unknown: VideoProbe = { duration: null, width: 0, height: 0, previewable: false };
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    const timeouts: ReturnType<typeof setTimeout>[] = [];
    const intervals: ReturnType<typeof setInterval>[] = [];
    let done = false;
    let sizing = false;
    const finish = (p: VideoProbe) => {
      if (done) return;
      done = true;
      timeouts.forEach(clearTimeout);
      intervals.forEach(clearInterval);
      v.removeAttribute("src");
      v.load();
      URL.revokeObjectURL(url);
      resolve(p);
    };
    // Waits up to 4 s for the first frame's size; a width still 0 means no decoder for it.
    const sizeThenFinish = (duration: number | null) => {
      if (sizing) return;
      sizing = true;
      const sized = (): VideoProbe | null =>
        v.videoWidth > 0
          ? { duration, width: v.videoWidth, height: v.videoHeight, previewable: true }
          : null;
      const now = sized();
      if (now) return finish(now);
      intervals.push(
        setInterval(() => {
          const s = sized();
          if (s) finish(s);
        }, 250),
      );
      timeouts.push(setTimeout(() => finish({ ...unknown, duration }), NO_FRAMES_WAIT_MS));
    };
    const metadataTimeout = setTimeout(() => finish(unknown), PROBE_TIMEOUT_MS);
    timeouts.push(metadataTimeout);
    v.addEventListener("loadedmetadata", () => {
      clearTimeout(metadataTimeout);
      if (v.duration !== Infinity) {
        sizeThenFinish(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null);
        return;
      }
      const onChange = () => {
        if (!Number.isFinite(v.duration)) return;
        v.removeEventListener("durationchange", onChange);
        const duration = v.duration > 0 ? v.duration : null;
        v.currentTime = 0;
        sizeThenFinish(duration);
      };
      v.addEventListener("durationchange", onChange);
      timeouts.push(setTimeout(() => sizeThenFinish(null), INFINITE_DURATION_WAIT_MS));
      v.currentTime = 1e9;
    });
    v.addEventListener("error", () => finish(unknown));
    v.src = url;
  });
}

/** The real browser environment. Reads the head with `Blob.slice`, decodes photos in the worker. */
export function browserInspectEnv(): InspectEnv {
  return {
    async readHead(file, n) {
      return new Uint8Array(await file.slice(0, n).arrayBuffer());
    },
    decodeImage: (file, resizeWidth, opts) => decodePreview(file, resizeWidth, 0, opts),
    probeVideo,
    objectUrl: (blob) => URL.createObjectURL(blob),
  };
}

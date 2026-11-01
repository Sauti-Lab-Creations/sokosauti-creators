// Video covers (spec 5.3 and S8). The default is the brightest of three samples, skipping black
// frames, so a reel never opens on a black card. The creator can choose another frame on the
// filmstrip. If capture fails, a branded placeholder JPEG is made instead, so `cover_url` is never an
// .mp4. The scoring is pure; the frame grabs need a <video> and a canvas.

/** Where the default cover is sampled, as fractions of the duration. */
export const COVER_SAMPLES = [0.1, 0.3, 0.5] as const;
/** A sample darker than this mean luma (0 to 255) counts as black. */
export const DARK_LUMA = 16;
/** The captured cover: long edge at most 1280, JPEG 0.82. */
export const COVER_MAX_EDGE = 1280;
export const COVER_QUALITY = 0.82;
/** Filmstrip frames: 8, or 5 on the low tier. */
export const FILMSTRIP_FRAMES = 8;
export const FILMSTRIP_FRAMES_LOW = 5;

/** The sample times for the default cover: 10%, 30% and 50%, each kept within [0.2 s, d − 0.1 s]. */
export function coverSampleTimes(duration: number): number[] {
  const lo = 0.2;
  const hi = Math.max(lo, duration - 0.1);
  return COVER_SAMPLES.map((f) => Math.min(hi, Math.max(lo, duration * f)));
}

/** The filmstrip's frame times: the middle of each of `n` equal parts. */
export function filmstripTimes(duration: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * duration);
}

/** Mean luma (Rec. 709: 0.2126 R + 0.7152 G + 0.0722 B) of RGBA pixels, 0 to 255. */
export function meanLuma(rgba: ArrayLike<number>): number {
  const px = Math.floor(rgba.length / 4);
  if (px === 0) return 0;
  let sum = 0;
  for (let i = 0; i < px * 4; i += 4) {
    sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  }
  return sum / px;
}

/**
 * The default cover time: the brightest sample that isn't black. If every sample is black (or none
 * could be read), the middle of the clip.
 */
export function pickCoverTime(samples: { t: number; luma: number }[], duration: number): number {
  const lit = samples.filter((s) => s.luma >= DARK_LUMA);
  if (!lit.length) return coverSampleTimes(duration)[2];
  return lit.reduce((best, s) => (s.luma > best.luma ? s : best)).t;
}

/** Two-letter initials for the placeholder: "Amina Wanjiru" → "AW", "amina" → "A". */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts.slice(0, 1);
  return letters.map((p) => [...p][0]?.toUpperCase() ?? "").join("");
}

/** Seeks and resolves once the frame at `t` can be drawn (requestVideoFrameCallback, else seeked). */
export function seekTo(video: HTMLVideoElement, t: number, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    let done = false;
    const timer = setTimeout(() => end(new Error("Seek timed out")), timeoutMs);
    const end = (err?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      if (err) reject(err);
      else resolve();
    };
    const onSeeked = () => {
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(() => end());
      else end();
    };
    const onError = () => end(new Error("Video error"));
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    if (Math.abs(video.currentTime - t) < 0.001 && video.readyState >= 2) end();
    else video.currentTime = t;
  });
}

function canvasOf(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function toJpeg(c: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Encode failed"))), "image/jpeg", quality),
  );
}

/** Mean luma of the current frame, drawn at 32 × 32. */
export function frameLuma(video: HTMLVideoElement): number {
  const c = canvasOf(32, 32);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return 0;
  ctx.drawImage(video, 0, 0, 32, 32);
  return meanLuma(ctx.getImageData(0, 0, 32, 32).data);
}

/** The frame at `t` as a JPEG: long edge at most 1280, quality 0.82 (S8 "On close"). */
export async function frameAt(
  video: HTMLVideoElement,
  t: number,
  opts: { maxEdge?: number; quality?: number } = {},
): Promise<Blob> {
  await seekTo(video, t);
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error("No frame");
  const scale = Math.min(1, (opts.maxEdge ?? COVER_MAX_EDGE) / Math.max(w, h));
  const c = canvasOf(Math.round(w * scale), Math.round(h * scale));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("No 2D context");
  ctx.drawImage(video, 0, 0, c.width, c.height);
  return await toJpeg(c, opts.quality ?? COVER_QUALITY);
}

/** Samples 10%, 30% and 50% of the clip and returns the default cover time. */
export async function defaultCoverTime(video: HTMLVideoElement, duration: number): Promise<number> {
  const samples: { t: number; luma: number }[] = [];
  for (const t of coverSampleTimes(duration)) {
    try {
      await seekTo(video, t);
      samples.push({ t, luma: frameLuma(video) });
    } catch {
      // An unreadable sample just doesn't count.
    }
  }
  return pickCoverTime(samples, duration);
}

/**
 * The default cover (S3 step 6): the brightest sample, captured at full size. Null when no frame
 * could be captured: the upload then makes the branded placeholder (`placeholderCover`).
 */
export async function chooseDefaultCover(
  video: HTMLVideoElement,
  duration: number,
): Promise<{ at: number; blob: Blob } | null> {
  try {
    const at = await defaultCoverTime(video, duration);
    return { at, blob: await frameAt(video, at) };
  } catch {
    return null;
  }
}

/** A small filmstrip frame (48 × 64 by default, drawn at 2×) as a JPEG, or null when it can't be drawn. */
export async function filmstripFrame(
  video: HTMLVideoElement,
  t: number,
  size: { width: number; height: number } = { width: 48, height: 64 },
): Promise<Blob | null> {
  try {
    await seekTo(video, t);
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    // Cover-fit the frame into the thumbnail.
    const scale = Math.max(size.width / w, size.height / h);
    const sw = size.width / scale;
    const sh = size.height / scale;
    const c = canvasOf(size.width * 2, size.height * 2);
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    return await toJpeg(c, 0.7);
  } catch {
    return null;
  }
}

/** The placeholder's long edge, and its size when the clip's size isn't known (9:16). */
const PLACEHOLDER_LONG = 1280;
const PLACEHOLDER_DEFAULT = { width: 720, height: 1280 } as const;
/** Its shortest edge, so the circle and initials always fit (a clip wider than 8:1). */
const PLACEHOLDER_SHORT_MIN = 160;

/**
 * The placeholder's pixel size: the clip's own shape with its long edge 1280, so a Home card, the
 * post sheet and the Reels tab take their first box from the poster's header at the clip's shape
 * (home-fit: a 16:9 clip with the 9:16 placeholder started as a 4:5 card and shrank when its
 * metadata came). 720 × 1280 when the clip's size isn't known.
 */
export function placeholderSize(clip?: { width: number; height: number } | null): {
  width: number;
  height: number;
} {
  const w = clip?.width ?? 0;
  const h = clip?.height ?? 0;
  if (!(w > 0 && h > 0 && Number.isFinite(w / h))) return { ...PLACEHOLDER_DEFAULT };
  const short = (a: number, b: number) =>
    Math.max(PLACEHOLDER_SHORT_MIN, Math.round((PLACEHOLDER_LONG * a) / b));
  return w >= h
    ? { width: PLACEHOLDER_LONG, height: short(h, w) }
    : { width: short(w, h), height: PLACEHOLDER_LONG };
}

/**
 * The branded placeholder cover, at the clip's shape (`placeholderSize`; 720 × 1280 unknown):
 * `#14110E`, a 96 px orange gradient circle with a play glyph, and the creator's initials in Sora 64
 * under it, or beside it on a canvas too short for both (a wide clip).
 */
export async function placeholderCover(
  name: string,
  clip?: { width: number; height: number } | null,
): Promise<Blob> {
  const { width: W, height: H } = placeholderSize(clip);
  const c = canvasOf(W, H);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("No 2D context");
  ctx.fillStyle = "#14110E";
  ctx.fillRect(0, 0, W, H);
  // Stacked (720 × 1280: the circle at 560, the initials at 720) when there's room, else side by side.
  const stacked = H >= 480;
  const cx = stacked ? W / 2 : W / 2 - 80;
  const cy = stacked ? H / 2 - 80 : H / 2;
  const g = ctx.createLinearGradient(cx - 48, cy - 48, cx + 48, cy + 48);
  g.addColorStop(0, "#FF8C2D");
  g.addColorStop(1, "#E94024");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0B0907";
  ctx.beginPath();
  ctx.moveTo(cx - 14, cy - 20);
  ctx.lineTo(cx + 22, cy);
  ctx.lineTo(cx - 14, cy + 20);
  ctx.closePath();
  ctx.fill();
  const initials = initialsOf(name);
  if (initials) {
    ctx.fillStyle = "#FBF8F5";
    ctx.font = "700 64px Sora, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials, stacked ? cx : W / 2 + 80, stacked ? cy + 160 : cy);
  }
  return await toJpeg(c, COVER_QUALITY);
}

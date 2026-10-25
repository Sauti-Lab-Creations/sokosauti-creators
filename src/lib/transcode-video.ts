// Client-only lazy ffmpeg.wasm video optimizer.
//
// Edited videos with speed-ramped / forwarded sections often arrive as VFR
// (variable frame rate) MP4s. Browsers can stutter on those files, especially
// in a full-screen vertical video feed, so every normal-sized upload is rebuilt as a web-safe
// H.264 + AAC MP4 at a constant 30fps with the moov atom at the front.

let ffmpegInstance: import("@ffmpeg/ffmpeg").FFmpeg | null = null;
let loadingPromise: Promise<import("@ffmpeg/ffmpeg").FFmpeg> | null = null;
let transcodeQueue: Promise<void> = Promise.resolve();

const CORE_BASE = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd";
const MAX_CLIENT_TRANSCODE_BYTES = 500 * 1024 * 1024;

function uniqueName(prefix: string, ext: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
}

async function withTranscodeLock<T>(work: () => Promise<T>): Promise<T> {
  const previous = transcodeQueue;
  let release: () => void = () => {};
  transcodeQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

async function getFFmpeg() {
  if (ffmpegInstance) return ffmpegInstance;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const { toBlobURL } = await import("@ffmpeg/util");
    const ff = new FFmpeg();
    await ff.load({
      coreURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
    });
    ffmpegInstance = ff;
    return ff;
  })();
  return loadingPromise;
}

export function shouldTranscode(file: File): boolean {
  if (!file.type.startsWith("video/") && !/\.(mov|m4v|mkv|avi|webm|hevc|mp4|3gp|flv|wmv|ts|mts|m2ts)$/i.test(file.name)) return false;
  // Always normalize: editor exports (CapCut, InShot, Premiere) often ship
  // variable-frame-rate MP4s with sped-up segments that lag on web playback.
  // The remux path now does a fast CFR re-encode so even MP4 inputs are
  // smoothed. Only skip truly huge files (>500MB) — those are too big to
  // process client-side and need server-side handling.
  if (file.size > MAX_CLIENT_TRANSCODE_BYTES) return false;
  return true;
}

function cfrArgs(crf: string) {
  return [
    "-fflags", "+genpts",
    "-i",
    "__INPUT__",
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-vf", "fps=30,scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))',format=yuv420p",
    "-fps_mode", "cfr",
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-tune", "fastdecode",
    "-crf", crf,
    "-maxrate", "1800k",
    "-bufsize", "3600k",
    "-profile:v", "main",
    "-level", "4.1",
    "-g", "60",
    "-keyint_min", "60",
    "-sc_threshold", "0",
    "-c:a", "aac",
    "-b:a", "128k",
    "-ar", "44100",
    "-af", "aresample=async=1:first_pts=0",
    "-movflags", "+faststart",
    "-avoid_negative_ts", "make_zero",
    "__OUTPUT__",
  ];
}

function materializeArgs(args: string[], inputName: string, outputName: string) {
  return args.map((arg) => (arg === "__INPUT__" ? inputName : arg === "__OUTPUT__" ? outputName : arg));
}

async function normalizeFast(file: File): Promise<File | null> {
  try {
    const { fetchFile } = await import("@ffmpeg/util");
    const ff = await getFFmpeg();
    const ext = (file.name.split(".").pop() || "mov").toLowerCase();
    const inputName = uniqueName("input", ext);
    const outputName = uniqueName("output", "mp4");
    await ff.writeFile(inputName, await fetchFile(file));
    await ff.exec(materializeArgs(cfrArgs("25"), inputName, outputName));
    const data = await ff.readFile(outputName);
    const u8 = data as Uint8Array;
    try { await ff.deleteFile(inputName); } catch {}
    try { await ff.deleteFile(outputName); } catch {}
    if (!u8 || u8.byteLength < 1024) return null;
    const blob = new Blob([u8.buffer as ArrayBuffer], { type: "video/mp4" });
    const newName = file.name.replace(/\.[^.]+$/, "") + ".mp4";
    return new File([blob], newName, { type: "video/mp4" });
  } catch {
    return null;
  }
}

async function fullTranscode(file: File, onProgress?: (pct: number) => void): Promise<File> {
  const { fetchFile } = await import("@ffmpeg/util");
  const ff = await getFFmpeg();
  const inputName = uniqueName("full-input", (file.name.split(".").pop() || "mov").toLowerCase());
  const outputName = uniqueName("full-output", "mp4");
  const onProg = ({ progress }: { progress: number }) => {
    onProgress?.(Math.max(0, Math.min(1, progress)));
  };
  ff.on("progress", onProg);
  try {
    await ff.writeFile(inputName, await fetchFile(file));
    await ff.exec(materializeArgs(cfrArgs("27"), inputName, outputName));
    const data = await ff.readFile(outputName);
    const u8 = data as Uint8Array;
    try { await ff.deleteFile(inputName); } catch {}
    try { await ff.deleteFile(outputName); } catch {}
    const blob = new Blob([u8.buffer as ArrayBuffer], { type: "video/mp4" });
    const newName = file.name.replace(/\.[^.]+$/, "") + ".mp4";
    return new File([blob], newName, { type: "video/mp4" });
  } finally {
    ff.off("progress", onProg);
  }
}

export async function transcodeToMp4(
  file: File,
  onProgress?: (pct: number) => void,
): Promise<File> {
  return withTranscodeLock(async () => {
    onProgress?.(0.05);
    const normalized = await normalizeFast(file);
    if (normalized) {
      onProgress?.(1);
      return normalized;
    }
    return fullTranscode(file, onProgress);
  });
}

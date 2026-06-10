// Client-only lazy ffmpeg.wasm transcoder.
// Converts videos (especially .mov / HEVC) into web-friendly MP4 (H.264 + AAC, faststart)
// so playback in browsers starts almost instantly.

let ffmpegInstance: import("@ffmpeg/ffmpeg").FFmpeg | null = null;
let loadingPromise: Promise<import("@ffmpeg/ffmpeg").FFmpeg> | null = null;

// Single-threaded UMD build — no SharedArrayBuffer / COOP+COEP required.
const CORE_BASE = "https://unpkg.com/@ffmpeg/[email protected]/dist/umd";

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
  const isMp4 = file.type === "video/mp4" || /\.mp4$/i.test(file.name);
  // Re-encode large MP4s too — they likely lack +faststart and will buffer heavily
  const isLargeMp4 = isMp4 && file.size > 80 * 1024 * 1024;
  return !isMp4 || isLargeMp4;
}

export async function transcodeToMp4(
  file: File,
  onProgress?: (pct: number) => void
): Promise<File> {
  const { fetchFile } = await import("@ffmpeg/util");
  const ff = await getFFmpeg();

  const inputName = "input." + (file.name.split(".").pop() || "mov").toLowerCase();
  const outputName = "output.mp4";

  const progressHandler = ({ progress }: { progress: number }) => {
    if (onProgress) onProgress(Math.max(0, Math.min(1, progress)));
  };
  ff.on("progress", progressHandler);

  try {
    await ff.writeFile(inputName, await fetchFile(file));
    // H.264 baseline-ish profile, AAC audio, +faststart for instant streaming start.
    await ff.exec([
      "-i", inputName,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "26",
      "-pix_fmt", "yuv420p",
      "-vf", "scale='min(1280,iw)':-2",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
      outputName,
    ]);
    const data = await ff.readFile(outputName);
    const u8 = data as Uint8Array;
    const blob = new Blob([u8.buffer as ArrayBuffer], { type: "video/mp4" });
    const newName = file.name.replace(/\.[^.]+$/, "") + ".mp4";
    try { await ff.deleteFile(inputName); } catch {}
    try { await ff.deleteFile(outputName); } catch {}
    return new File([blob], newName, { type: "video/mp4" });
  } finally {
    ff.off("progress", progressHandler);
  }
}
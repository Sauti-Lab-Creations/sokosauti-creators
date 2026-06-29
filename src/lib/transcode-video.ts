// Client-only lazy ffmpeg.wasm video optimizer.
//
// Strategy (fast path first):
//   1. If the file is already a small/medium MP4, ship it as-is (zero work).
//   2. Try a REMUX only: `-c copy -movflags +faststart`. This rewrites the
//      moov atom to the front so the browser can start streaming instantly,
//      WITHOUT re-encoding. Typical phone .mov (H.264 + AAC) finishes in
//      under a second even for long clips.
//   3. Only if remux fails (incompatible codec like HEVC, or non-MP4
//      container ffmpeg can't copy) do we fall back to a real H.264
//      transcode.
//
// This keeps "upload feels instant" for ~95% of real-world phone videos.

let ffmpegInstance: import("@ffmpeg/ffmpeg").FFmpeg | null = null;
let loadingPromise: Promise<import("@ffmpeg/ffmpeg").FFmpeg> | null = null;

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
  // Always normalize: editor exports (CapCut, InShot, Premiere) often ship
  // variable-frame-rate MP4s with sped-up segments that lag on web playback.
  // The remux path now does a fast CFR re-encode so even MP4 inputs are
  // smoothed. Only skip truly huge files (>500MB) — those are too big to
  // process client-side and need server-side handling.
  if (file.size > 500 * 1024 * 1024) return false;
  return true;
}

async function tryRemux(file: File): Promise<File | null> {
  try {
    const { fetchFile } = await import("@ffmpeg/util");
    const ff = await getFFmpeg();
    const ext = (file.name.split(".").pop() || "mov").toLowerCase();
    const inputName = `in.${ext}`;
    const outputName = "out.mp4";
    await ff.writeFile(inputName, await fetchFile(file));
    // Normalize timing so variable-frame-rate edits (sped-up segments from
    // CapCut/InShot/Premiere) play smoothly. Video is re-encoded ultrafast to
    // a constant 30 fps with regular keyframes; audio is stream-copied to
    // keep the path fast. Pure stream-copy remux preserves VFR and lags on
    // playback, so this is the right default for upload-side processing.
    await ff.exec([
      "-i", inputName,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "23",
      "-pix_fmt", "yuv420p",
      "-vsync", "cfr",
      "-r", "30",
      "-g", "60",
      "-keyint_min", "60",
      "-sc_threshold", "0",
      "-c:a", "copy",
      "-movflags", "+faststart",
      outputName,
    ]);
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
  const inputName = "input." + (file.name.split(".").pop() || "mov").toLowerCase();
  const outputName = "output.mp4";
  const onProg = ({ progress }: { progress: number }) => {
    onProgress?.(Math.max(0, Math.min(1, progress)));
  };
  ff.on("progress", onProg);
  try {
    await ff.writeFile(inputName, await fetchFile(file));
    await ff.exec([
      "-i", inputName,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "26",
      "-pix_fmt", "yuv420p",
      "-vf", "scale='min(1280,iw)':-2",
      // Normalize variable-frame-rate exports (sped-up edits from CapCut /
      // InShot / Premiere) to constant 30 fps with a keyframe every 2s so
      // playback doesn't stall when ramping through sped-up segments.
      "-vsync", "cfr",
      "-r", "30",
      "-g", "60",
      "-keyint_min", "60",
      "-sc_threshold", "0",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
      outputName,
    ]);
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
  // Fast path: try remux first. Near-instant for H.264 .mov / .mp4.
  onProgress?.(0.05);
  const remuxed = await tryRemux(file);
  if (remuxed) {
    onProgress?.(1);
    return remuxed;
  }
  // Fallback: full re-encode (HEVC, exotic codecs, broken containers).
  return fullTranscode(file, onProgress);
}

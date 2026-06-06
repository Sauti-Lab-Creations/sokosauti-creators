// Capture a JPEG poster frame from a video File entirely in the browser.
// No ffmpeg needed — uses a hidden <video> + <canvas>. Fast (<1s typical).

export async function captureVideoPoster(file: File, atSeconds = 0.1): Promise<File | null> {
  if (typeof document === "undefined") return null;
  if (!file.type.startsWith("video/") && !/\.(mov|mp4|webm|m4v|avi|mkv)$/i.test(file.name)) {
    return null;
  }

  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = "anonymous";
    video.src = url;

    let settled = false;
    const finish = (result: File | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(result);
    };

    const timeout = setTimeout(() => finish(null), 8000);

    video.addEventListener("loadedmetadata", () => {
      try {
        video.currentTime = Math.min(atSeconds, Math.max(0, (video.duration || 1) * 0.05));
      } catch {
        finish(null);
      }
    });

    video.addEventListener("seeked", () => {
      try {
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return finish(null);
        const max = 1280;
        const scale = Math.min(1, max / Math.max(w, h));
        const cw = Math.round(w * scale);
        const ch = Math.round(h * scale);
        const canvas = document.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish(null);
        ctx.drawImage(video, 0, 0, cw, ch);
        canvas.toBlob(
          (blob) => {
            clearTimeout(timeout);
            if (!blob) return finish(null);
            finish(new File([blob], "poster.jpg", { type: "image/jpeg" }));
          },
          "image/jpeg",
          0.82,
        );
      } catch {
        finish(null);
      }
    });

    video.addEventListener("error", () => finish(null));
  });
}

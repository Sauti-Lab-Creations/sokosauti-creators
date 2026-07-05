import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

type Props = React.VideoHTMLAttributes<HTMLVideoElement> & {
  src?: string;
};

/**
 * Network-aware video player.
 *
 * - HLS (`.m3u8`): adaptive bitrate via hls.js with an ABR config tuned to
 *   the user's current connection (Network Information API). Slow networks
 *   start at the lowest rendition and are capped so we never try to pull a
 *   bitrate the link can't sustain. Fast networks get auto / highest.
 * - Native HLS (Safari/iOS): uses the built-in player.
 * - MP4/WebM: plays directly with stall-recovery — if the player stalls
 *   (`waiting`/`stalled`) we nudge `currentTime` so playback resumes
 *   instead of freezing mid-clip. `preload` is downgraded on slow links.
 *
 * Quality stays high when bandwidth allows; on weak networks the player
 * drops to a lighter stream/buffer instead of stuttering.
 */

type Eff = "slow-2g" | "2g" | "3g" | "4g" | "5g" | undefined;

function readConnection(): { effectiveType: Eff; saveData: boolean; downlink: number } {
  if (typeof navigator === "undefined") return { effectiveType: undefined, saveData: false, downlink: 10 };
  const c = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
  return {
    effectiveType: c?.effectiveType as Eff,
    saveData: !!c?.saveData,
    downlink: typeof c?.downlink === "number" ? c.downlink : 10,
  };
}

function isSlow(eff: Eff, saveData: boolean) {
  if (saveData) return true;
  return eff === "slow-2g" || eff === "2g" || eff === "3g";
}

export const AdaptiveVideo = forwardRef<HTMLVideoElement, Props>(function AdaptiveVideo(
  { src, preload, ...rest },
  ref,
) {
  const innerRef = useRef<HTMLVideoElement | null>(null);
  useImperativeHandle(ref, () => innerRef.current as HTMLVideoElement);

  // Stall recovery for plain MP4/WebM — when the buffer underruns on a weak
  // network, browsers sometimes sit on `waiting` indefinitely. Nudging
  // currentTime forces a fresh range request and playback resumes.
  useEffect(() => {
    const video = innerRef.current;
    if (!video) return;
    let stallTimer: number | undefined;
    const onLoaded = () => {
      // Some browsers cache playbackRate across <video> reuse; force 1x so
      // we don't accidentally play a clip faster/slower than authored.
      try { if (video.playbackRate !== 1) video.playbackRate = 1; } catch {}
    };
    video.addEventListener("loadedmetadata", onLoaded);
    const onWaiting = () => {
      window.clearTimeout(stallTimer);
      stallTimer = window.setTimeout(() => {
        try {
          if (video.readyState < 3 && !video.paused) {
            // tiny seek forward to kick the buffer
            video.currentTime = Math.max(0, video.currentTime + 0.01);
          }
        } catch {}
      }, 4000);
    };
    const onPlaying = () => window.clearTimeout(stallTimer);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("stalled", onWaiting);
    video.addEventListener("playing", onPlaying);
    return () => {
      window.clearTimeout(stallTimer);
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("stalled", onWaiting);
      video.removeEventListener("playing", onPlaying);
    };
  }, [src]);

  useEffect(() => {
    const video = innerRef.current;
    if (!video || !src) return;
    let fallbackObjectUrl: string | null = null;
    let fallbackTried = false;

    const { effectiveType, saveData, downlink } = readConnection();
    const slow = isSlow(effectiveType, saveData);

    // Network-aware preload override. Caller's `preload` wins if explicit
    // "none"/"metadata"; otherwise we downgrade on slow links.
    if (!preload) {
      video.preload = slow ? "metadata" : "auto";
    } else {
      video.preload = preload as "" | "auto" | "metadata" | "none";
    }

    const isHls = /\.m3u8(\?|$)/i.test(src);
    if (!isHls) {
      const onPlainError = async () => {
        if (fallbackTried || !/\.mp4(\?|$)/i.test(src)) return;
        fallbackTried = true;
        try {
          const resp = await fetch(src, { mode: "cors" });
          if (!resp.ok) return;
          const blob = await resp.blob();
          fallbackObjectUrl = URL.createObjectURL(new Blob([blob], { type: "video/mp4" }));
          video.src = fallbackObjectUrl;
          video.load();
          if (!video.paused) await video.play().catch(() => {});
        } catch {
          /* keep the browser error state */
        }
      };
      video.addEventListener("error", onPlainError);
      if (video.src !== src) video.src = src;
      return () => {
        video.removeEventListener("error", onPlainError);
        if (fallbackObjectUrl) URL.revokeObjectURL(fallbackObjectUrl);
      };
    }

    // Safari / iOS — native HLS handles ABR internally
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      return;
    }

    let destroyed = false;
    let hls: import("hls.js").default | null = null;

    (async () => {
      const Hls = (await import("hls.js")).default;
      if (destroyed) return;
      if (!Hls.isSupported()) {
        video.src = src;
        return;
      }
      // Bandwidth cap (bits/sec) derived from Network Information API.
      // downlink is in Mbps; we use 70% of it as a safety margin.
      const capBps = Math.max(300_000, Math.floor(downlink * 1_000_000 * 0.7));

      hls = new Hls({
        lowLatencyMode: true,
        enableWorker: true,
        // On slow links: smaller buffer + start at lowest rendition so the
        // first frame paints fast and we never queue more than we can play.
        maxBufferLength: slow ? 8 : 20,
        maxMaxBufferLength: slow ? 15 : 45,
        backBufferLength: slow ? 5 : 15,
        startLevel: slow ? 0 : -1,
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: slow ? 500_000 : 2_000_000,
        maxStarvationDelay: 4,
        maxLoadingDelay: 4,
      });
      hls.loadSource(src);
      hls.attachMedia(video);
      // Hard cap quality to what the connection can actually carry — keeps
      // ABR from oscillating up into a rendition that will stall.
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!hls) return;
        const levels = hls.levels || [];
        const maxIdx = levels.reduce((best, lvl, idx) => (lvl.bitrate <= capBps ? idx : best), 0);
        hls.autoLevelCapping = Math.max(0, maxIdx);
      });
      // Auto-recover from transient network/media errors instead of dying.
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!hls || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          try { hls.startLoad(); } catch {}
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try { hls.recoverMediaError(); } catch {}
        }
      });
    })();

    return () => {
      destroyed = true;
      try { hls?.destroy(); } catch {}
      if (fallbackObjectUrl) URL.revokeObjectURL(fallbackObjectUrl);
    };
  }, [src, preload]);

  return <video ref={innerRef} preload={preload} {...rest} />;
});

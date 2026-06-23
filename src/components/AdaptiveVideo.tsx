import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

type Props = React.VideoHTMLAttributes<HTMLVideoElement> & {
  src?: string;
};

/**
 * AdaptiveVideo
 * - If `src` is an HLS manifest (`.m3u8`), play via hls.js with adaptive bitrate.
 * - On Safari/iOS, native HLS is used (no extra JS).
 * - Otherwise plays the URL directly (MP4/WebM).
 *
 * To get true ABR + instant start, point `src` at an HLS manifest from
 * Cloudflare Stream / Mux / Bunny Stream. Existing MP4 URLs keep working.
 */
export const AdaptiveVideo = forwardRef<HTMLVideoElement, Props>(function AdaptiveVideo(
  { src, ...rest },
  ref,
) {
  const innerRef = useRef<HTMLVideoElement | null>(null);
  useImperativeHandle(ref, () => innerRef.current as HTMLVideoElement);

  useEffect(() => {
    const video = innerRef.current;
    if (!video || !src) return;

    const isHls = /\.m3u8(\?|$)/i.test(src);
    if (!isHls) {
      if (video.src !== src) video.src = src;
      return;
    }

    // Safari / iOS — native HLS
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
      hls = new Hls({
        lowLatencyMode: true,
        enableWorker: true,
        // Aggressive ABR for poor networks
        maxBufferLength: 15,
        maxMaxBufferLength: 30,
        backBufferLength: 10,
        startLevel: -1, // auto pick start quality
        capLevelToPlayerSize: true,
      });
      hls.loadSource(src);
      hls.attachMedia(video);
    })();

    return () => {
      destroyed = true;
      try { hls?.destroy(); } catch {}
    };
  }, [src]);

  return <video ref={innerRef} {...rest} />;
});

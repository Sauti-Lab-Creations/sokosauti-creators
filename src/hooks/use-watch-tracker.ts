import { useCallback, useEffect, useRef } from "react";
import { useServerFn } from "@tanstack/react-start";
import { recordWatchSession } from "@/lib/postViews.functions";
import { noteAttention, watchWeight, type TastePost } from "@/lib/feed-taste";

/**
 * Measures how long a viewer actually stays watching a video element and
 * reports the session when they scroll away, leave, or the tab is hidden.
 * This is the core attention signal behind the feed ranker, and (with
 * `taste`) feeds the viewer's own For You profile too.
 */
export function useWatchTracker(
  postId: string,
  videoRef: React.RefObject<HTMLVideoElement | null>,
  taste?: { post: TastePost; inGrid: boolean },
) {
  const record = useServerFn(recordWatchSession);
  const watchedMs = useRef(0);
  const lastTick = useRef<number | null>(null);
  const sent = useRef(false);

  const tick = useCallback(() => {
    const now = Date.now();
    if (lastTick.current !== null) {
      const delta = now - lastTick.current;
      // Ignore absurd deltas (tab suspended / device sleep).
      if (delta > 0 && delta < 5_000) watchedMs.current += delta;
    }
    lastTick.current = now;
  }, []);

  const start = useCallback(() => {
    lastTick.current = Date.now();
  }, []);

  const flush = useCallback(() => {
    tick();
    lastTick.current = null;
    const ms = Math.round(watchedMs.current);
    if (sent.current || ms < 300) return;
    sent.current = true;
    const v = videoRef.current;
    const durationMs = v && isFinite(v.duration) ? Math.round(v.duration * 1000) : 0;
    const completed = !!durationMs && ms >= durationMs * 0.85;
    if (taste) noteAttention(taste.post, watchWeight(ms, completed, taste.inGrid));
    void record({ data: { postId, watchedMs: ms, durationMs, completed } }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- taste.post is keyed by postId
  }, [postId, record, tick, videoRef, taste?.inGrid]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onPlay = () => start();
    const onPause = () => tick();
    const onTime = () => tick();
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    v.addEventListener("play", onPlay);
    v.addEventListener("playing", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("ended", onPause);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    if (!v.paused) start();
    return () => {
      v.removeEventListener("play", onPlay);
      v.removeEventListener("playing", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("ended", onPause);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush, start, tick, videoRef]);

  return { flush };
}

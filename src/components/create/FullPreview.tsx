import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Volume2, VolumeX, X } from "lucide-react";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import { MIN_RATIO } from "@/lib/media/feedRatio";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { t } from "./copy";
import { stageRatio, swipeCloses } from "./composerLogic";
import { EASE_ACCEL, LOW_TIER_MS, STATE_LAYER, usePresence } from "./composerHooks";
import { SlideImage, VideoSlot } from "./MediaStage";
import type { Draft, PickedPhoto } from "./types";

/** The feed window shows for 1.5 s when the preview opens, then fades over 300 ms. */
const FEED_VIEW_MS = 1500;

const ROUND_BTN = cn(
  "relative grid h-12 w-12 place-items-center rounded-full bg-chip-overlay text-white",
  FOCUS,
  STATE_LAYER,
);

/**
 * The full preview (spec S9): the media whole on black. A video plays with sound (the creator
 * tapped) with a sound button; a reel taller than 4:5 first shows the feed's 4:5 window for 1.5 s,
 * and the "Feed view" chip toggles it. Photos are swiped as they will post. Back, the X or a swipe
 * down (past 120 px or faster than 0.5 px/ms) closes it, sliding down as it fades.
 */
export function FullPreview({
  open,
  draft,
  slide,
  video,
  lowTier,
  onClose,
}: {
  open: boolean;
  draft: Draft;
  slide: number;
  video: HTMLVideoElement | null;
  lowTier: boolean;
  onClose: () => void;
}) {
  const { mounted, shown } = usePresence(open, lowTier ? LOW_TIER_MS : 250);
  if (!mounted) return null;
  return (
    <PreviewScreen
      open={open}
      shown={shown}
      draft={draft}
      slide={slide}
      video={video}
      lowTier={lowTier}
      onClose={onClose}
    />
  );
}

function PreviewScreen({
  open,
  shown,
  draft,
  slide,
  video,
  lowTier,
  onClose,
}: {
  open: boolean;
  shown: boolean;
  draft: Draft;
  slide: number;
  video: HTMLVideoElement | null;
  lowTier: boolean;
  onClose: () => void;
}) {
  const first = draft.media[0];
  const clip = first?.type === "video" ? first : null;
  const nativeRatio = clip && clip.width > 0 && clip.height > 0 ? clip.width / clip.height : null;
  const feedView =
    !!clip && draft.kind === "Reel" && nativeRatio !== null && nativeRatio < MIN_RATIO;
  const [sound, setSound] = useState(true);
  const [windowOn, setWindowOn] = useState(feedView);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [dy, setDy] = useState(0);
  const areaRef = useRef<HTMLDivElement>(null);
  const slidesRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ id: number; y: number; at: number } | null>(null);

  useEffect(() => pushThemeColor(THEME_COLORS.media), []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The 4:5 window shows first, then fades on its own.
  useEffect(() => {
    if (!feedView) return;
    const timer = setTimeout(() => setWindowOn(false), FEED_VIEW_MS);
    return () => clearTimeout(timer);
  }, [feedView]);

  // The creator tapped to get here, so the video plays with sound; it goes quiet when this closes.
  useEffect(() => {
    if (!video || !open) return;
    video.muted = !sound;
    video.play().catch(() => {
      video.muted = true;
      setSound(false);
      video.play().catch(() => {});
    });
  }, [video, open, sound]);
  useEffect(() => {
    if (!video) return;
    return () => {
      video.muted = true;
    };
  }, [video]);

  // Photos open on the slide the stage showed.
  useEffect(() => {
    const el = slidesRef.current;
    if (el && slide > 0) el.scrollLeft = el.clientWidth * slide;
  }, [slide]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    swipe.current = { id: e.pointerId, y: e.clientY, at: performance.now() };
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    if (!s || s.id !== e.pointerId) return;
    setDy(Math.max(0, e.clientY - s.y));
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.id !== e.pointerId) return;
    const d = Math.max(0, e.clientY - s.y);
    if (swipeCloses(d, performance.now() - s.at)) onClose();
    else setDy(0);
  };

  // The video's box inside the area (contain), and the feed's 4:5 window across its width.
  let box: { w: number; h: number } | null = null;
  if (clip && nativeRatio && area.w > 0 && area.h > 0) {
    box =
      area.w / area.h > nativeRatio
        ? { w: area.h * nativeRatio, h: area.h }
        : { w: area.w, h: area.w / nativeRatio };
  }

  const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
  const ratio = stageRatio(draft);
  const leaving = !open;
  const motion = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-[opacity,transform,translate,scale] duration-[250ms]";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("preview.a11y")}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      className={cn(
        "fixed inset-0 z-[80] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-black pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] motion-reduce:transition-none",
        motion,
        shown ? "opacity-100" : "opacity-0",
      )}
      style={{
        transform: lowTier ? undefined : `translateY(${leaving ? 48 : dy}px)`,
        transitionTimingFunction: leaving ? EASE_ACCEL : undefined,
        transitionDuration: dy && !leaving ? "0ms" : undefined,
      }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        swipe.current = null;
        setDy(0);
      }}
    >
      <div ref={areaRef} tabIndex={-1} className="relative min-h-0 flex-1 touch-pan-x outline-none">
        {clip ? (
          <>
            <VideoSlot video={video} active={open} fit="contain" className="h-full w-full" />
            {feedView && box && (
              <div
                aria-hidden
                className={cn(
                  "pointer-events-none absolute left-1/2 top-1/2 transition-opacity duration-300",
                  windowOn ? "opacity-100" : "opacity-0",
                )}
                style={{
                  width: box.w,
                  height: Math.min(box.h, box.w / MIN_RATIO),
                  transform: "translate(-50%, -50%)",
                  // The 1 px white/60 frame and the dimmed outside in one shadow list.
                  boxShadow: "0 0 0 1px rgb(255 255 255 / 0.6), 0 0 0 9999px rgb(0 0 0 / 0.45)",
                }}
              />
            )}
          </>
        ) : (
          <div
            ref={slidesRef}
            className="scrollbar-hide flex h-full snap-x snap-mandatory overflow-x-auto"
          >
            {photos.map((p, i) => (
              <div
                key={p.key}
                role="group"
                aria-roledescription="slide"
                aria-label={t("stage.slide.a11y", { i: i + 1, n: photos.length })}
                className="flex h-full w-full shrink-0 snap-center items-center justify-center"
              >
                <div
                  className="relative overflow-hidden"
                  style={{ aspectRatio: `${ratio}`, width: `min(100%, ${area.h * ratio}px)` }}
                >
                  <SlideImage photo={p} draft={draft} ratio={ratio} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pointer-events-none absolute inset-x-0 top-[env(safe-area-inset-top)] flex items-start justify-between p-2">
        <button
          ref={closeRef}
          type="button"
          aria-label={t("preview.close.a11y")}
          onClick={onClose}
          className={cn(ROUND_BTN, "pointer-events-auto")}
        >
          <X className="h-6 w-6" aria-hidden />
        </button>
        {feedView && (
          <button
            type="button"
            aria-pressed={windowOn}
            aria-label={t("preview.feedView.a11y")}
            onClick={() => setWindowOn((v) => !v)}
            className={cn(
              "pointer-events-auto relative mt-1.5 inline-flex h-9 items-center rounded-full bg-chip-overlay px-3 text-xs font-semibold text-white before:absolute before:-inset-1.5 before:content-['']",
              FOCUS,
            )}
          >
            {t("preview.feedView")}
          </button>
        )}
        {clip ? (
          <button
            type="button"
            aria-label={sound ? t("preview.soundOff.a11y") : t("preview.soundOn.a11y")}
            onClick={() => setSound((v) => !v)}
            className={cn(ROUND_BTN, "pointer-events-auto")}
          >
            {sound ? (
              <Volume2 className="h-6 w-6" aria-hidden />
            ) : (
              <VolumeX className="h-6 w-6" aria-hidden />
            )}
          </button>
        ) : (
          <span className="h-12 w-12" />
        )}
      </div>
    </div>
  );
}

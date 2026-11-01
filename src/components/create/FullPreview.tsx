import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Volume2, VolumeX, X } from "lucide-react";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import { MIN_RATIO } from "@/lib/media/feedRatio";
import { REEL_DOCK_H, REEL_INFO, REEL_TOP_BAR, homeFrame, reelPlace } from "@/lib/media/frames";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { VideoSlideChrome } from "@/components/videos/VideoSlideChrome";
import { t } from "./copy";
import { draftLabel, stageRatio, swipeCloses } from "./composerLogic";
import { EASE_ACCEL, LOW_TIER_MS, STATE_LAYER, usePresence } from "./composerHooks";
import { FEED_FRAMES, REELS_LAYOUT } from "./flags";
import { SlideImage, VideoSlot } from "./MediaStage";
import type { CreateMe, Draft, PickedPhoto } from "./types";

/** Before FEED_FRAMES the feed window showed for 1.5 s when the preview opened, then faded. */
const FEED_VIEW_MS = 1500;

const ROUND_BTN = cn(
  "relative grid h-12 w-12 place-items-center rounded-full bg-chip-overlay text-white",
  FOCUS,
  STATE_LAYER,
);

/** One half of the view switch at the top: a 36 px chip with a 48 px hit area. */
const VIEW_CHIP = cn(
  "relative inline-flex h-9 items-center whitespace-nowrap rounded-full px-3 text-xs font-semibold before:absolute before:-inset-x-0.5 before:-inset-y-1.5 before:content-['']",
  FOCUS,
);

/**
 * The full preview (spec S9; create-v3 1.4 item 9): the media on black as its destination shows
 * it. Photos are swiped as they will post. A video (stored Reel) that Home crops opens in Home view
 * (the whole frame, the centred Home window outlined and the rest dimmed, until the creator
 * switches to Full frame); a reel (stored Video) opens in Reels view, laid out exactly as the Reels
 * tab lays it out (reels-rename 7: `reelPlace` in the preview's box above a dock-high strip, the
 * chrome over a tall reel or under a wide one), with Clean to see the frame alone in the same place.
 * A video plays with sound (the creator tapped) with a sound button. Back, the X or a swipe down
 * (past 120 px or faster than 0.5 px/ms) closes it, sliding down as it fades.
 */
export function FullPreview({
  open,
  draft,
  me,
  slide,
  video,
  lowTier,
  onClose,
}: {
  open: boolean;
  draft: Draft;
  /** The creator, as the Reels view shows them. */
  me: CreateMe;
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
      me={me}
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
  me,
  slide,
  video,
  lowTier,
  onClose,
}: {
  open: boolean;
  shown: boolean;
  draft: Draft;
  me: CreateMe;
  slide: number;
  video: HTMLVideoElement | null;
  lowTier: boolean;
  onClose: () => void;
}) {
  const first = draft.media[0];
  const clip = first?.type === "video" ? first : null;
  const nativeRatio = clip && clip.width > 0 && clip.height > 0 ? clip.width / clip.height : null;
  // The window Home shows of a Reel: its Home frame, when that cuts the clip.
  const home = clip && draft.kind === "Reel" ? homeFrame("Reel", clip.width, clip.height) : null;
  const feedView = FEED_FRAMES
    ? !!home?.cropped && nativeRatio !== null
    : !!clip && draft.kind === "Reel" && nativeRatio !== null && nativeRatio < MIN_RATIO;
  const windowRatio = FEED_FRAMES && home ? home.ratio : MIN_RATIO;
  const videosView = FEED_FRAMES && !!clip && draft.kind === "Video";
  const [sound, setSound] = useState(true);
  const [windowOn, setWindowOn] = useState(feedView);
  // Reels view starts with the Reels tab's overlays; Clean shows the frame alone.
  const [chrome, setChrome] = useState(true);
  const [area, setArea] = useState({ w: 0, h: 0, font: 16 });
  // The stacked block's drawn height, which centres it with the reel as the Reels tab does.
  const [infoHeight, setInfoHeight] = useState<number | null>(null);
  const infoRef = useRef<HTMLDivElement>(null);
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
    const measure = () =>
      setArea({
        w: el.clientWidth,
        h: el.clientHeight,
        font: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
      });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Before FEED_FRAMES the 4:5 window showed first, then faded on its own; Home view now stays
  // until the creator switches to Full frame.
  useEffect(() => {
    if (!feedView || FEED_FRAMES) return;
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

  // The video's box inside the area (contain), and Home's window centred in it: across its width
  // for a tall Reel, across its height for one wider than 1.91:1.
  let box: { w: number; h: number } | null = null;
  if (clip && nativeRatio && area.w > 0 && area.h > 0) {
    box =
      area.w / area.h > nativeRatio
        ? { w: area.h * nativeRatio, h: area.h }
        : { w: area.w, h: area.w / nativeRatio };
  }
  const win =
    box && nativeRatio
      ? nativeRatio < windowRatio
        ? { w: box.w, h: Math.min(box.h, box.w / windowRatio) }
        : { w: Math.min(box.w, box.h * windowRatio), h: box.h }
      : null;

  // Reels view: the reel where the Reels tab puts it. The tab's column ends at the dock, so the
  // preview keeps a dock-high strip at the bottom; sizes follow the text size as the tab's do.
  const scale = area.font / 16;
  const reel =
    videosView && REELS_LAYOUT && area.w > 0 && area.h > 0
      ? reelPlace(
          nativeRatio,
          { w: area.w, h: area.h - Math.round(REEL_DOCK_H * scale) },
          {
            topBar: Math.round(REEL_TOP_BAR * scale),
            info: Math.round(REEL_INFO * scale),
            infoHeight: infoHeight ?? undefined,
          },
        )
      : null;
  const stackedChrome = reel?.layout === "stacked" && chrome;
  useEffect(() => {
    const el = infoRef.current;
    if (!stackedChrome || !el) return;
    const measure = () => setInfoHeight(el.offsetHeight || null);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stackedChrome]);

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
            <VideoSlot
              video={video}
              active={open}
              fit="contain"
              className={reel ? "absolute" : "h-full w-full"}
              style={
                reel
                  ? {
                      left: reel.media.x,
                      top: reel.media.y,
                      width: reel.media.w,
                      height: reel.media.h,
                    }
                  : undefined
              }
            />
            {feedView && box && win && (
              <div
                aria-hidden
                className={cn(
                  "pointer-events-none absolute left-1/2 top-1/2 overflow-hidden transition-opacity motion-reduce:transition-none",
                  lowTier ? "duration-[120ms]" : "duration-300",
                  windowOn ? "opacity-100" : "opacity-0",
                )}
                style={{ width: box.w, height: box.h, transform: "translate(-50%, -50%)" }}
              >
                <div
                  className="absolute left-1/2 top-1/2"
                  style={{
                    width: win.w,
                    height: win.h,
                    transform: "translate(-50%, -50%)",
                    // The 1 px frame and the dimmed outside in one shadow list, kept inside the
                    // video's own box so the black bars stay black.
                    boxShadow: FEED_FRAMES
                      ? "0 0 0 1px rgb(255 255 255 / 0.4), 0 0 0 9999px rgb(0 0 0 / 0.55)"
                      : "0 0 0 1px rgb(255 255 255 / 0.6), 0 0 0 9999px rgb(0 0 0 / 0.45)",
                  }}
                />
              </div>
            )}
            {reel && (
              // Where the Reels tab's dock would be: its hairline, so the strip reads as the dock.
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 border-t border-white/10"
                style={{ top: reel.stage.h }}
              />
            )}
            {videosView && chrome && (
              <div
                data-reel-preview={reel ? reel.layout : "legacy"}
                className="pointer-events-none absolute inset-x-0 top-0 [&_*]:pointer-events-none"
                style={reel ? { height: reel.stage.h } : { bottom: 0 }}
              >
                {reel?.layout === "stacked" ? (
                  <div
                    ref={infoRef}
                    className="absolute inset-x-0"
                    style={{ top: reel.media.y + reel.media.h }}
                  >
                    <VideoSlideChrome
                      preview
                      layout="stacked"
                      post={previewPost(draft, me)}
                      caption={draft.caption}
                      emptyCaption={t("preview.noCaption")}
                      label={draftLabel(draft)}
                      ratio={nativeRatio}
                      onFullscreen={reel.wide ? noop : undefined}
                    />
                  </div>
                ) : (
                  <VideoSlideChrome
                    preview
                    layout={reel ? "overlay" : undefined}
                    onFullscreen={reel?.wide ? noop : undefined}
                    post={previewPost(draft, me)}
                    caption={draft.caption}
                    emptyCaption={t("preview.noCaption")}
                    label={draftLabel(draft)}
                    ratio={nativeRatio}
                    width={reel ? `${reel.stage.w}px` : "min(100vw, 480px)"}
                  />
                )}
              </div>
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
        {feedView && !FEED_FRAMES && (
          // The rollback's one pill: the 4:5 window shows first, then fades on its own.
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
        {feedView && FEED_FRAMES && (
          <ViewSwitch
            first={{
              label: t("preview.homeView"),
              a11y: t("preview.homeView.a11y"),
              on: windowOn,
              pick: () => setWindowOn(true),
            }}
            second={{
              label: t("preview.fullFrame"),
              on: !windowOn,
              pick: () => setWindowOn(false),
            }}
          />
        )}
        {videosView && (
          <ViewSwitch
            first={{
              label: t("preview.videosView"),
              a11y: t("preview.videosView.a11y"),
              on: chrome,
              pick: () => setChrome(true),
            }}
            second={{ label: t("preview.clean"), on: !chrome, pick: () => setChrome(false) }}
          />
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

/** The draft as the Reels view's chrome shows it: a reel by the creator, their caption as its title. */
function previewPost(draft: Draft, me: CreateMe) {
  return {
    id: draft.id,
    type: "Video" as const,
    title: draft.caption,
    creator: {
      id: me.id,
      handle: me.handle ?? "you",
      display_name: me.displayName || me.handle || "You",
      avatar_url: null,
      verified: false,
    },
  };
}

/** The preview's icons do nothing; a function only says a wide reel shows Full screen. */
const noop = () => {};

type ViewChoice = { label: string; a11y?: string; on: boolean; pick: () => void };

/** The two views of a preview ("Home view" | "Full frame", "Reels view" | "Clean"), each pressed or not. */
function ViewSwitch({ first, second }: { first: ViewChoice; second: ViewChoice }) {
  const chip = (c: ViewChoice) => (
    <button
      type="button"
      aria-pressed={c.on}
      aria-label={c.a11y}
      onClick={c.pick}
      className={cn(VIEW_CHIP, c.on ? "bg-white text-black" : "text-white")}
    >
      {c.label}
    </button>
  );
  return (
    <div className="pointer-events-auto mt-1.5 flex gap-0.5 rounded-full bg-chip-overlay p-0.5 ring-1 ring-inset ring-white/20">
      {chip(first)}
      {chip(second)}
    </div>
  );
}

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ArrowLeft } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import {
  FILMSTRIP_FRAMES,
  FILMSTRIP_FRAMES_LOW,
  filmstripFrame,
  filmstripTimes,
} from "@/lib/create/cover";
import { HOME_MIN, VIDEO_STAGE_MAX, VIDEO_STAGE_MIN, differs, tileFrame } from "@/lib/media/frames";
import { cn } from "@/lib/utils";
import { FOCUS, SEGMENT_ON } from "@/components/collab/ui";
import { formatDuration, t } from "./copy";
import { coverKeyStep, positionOf, stageFit, stageRatio, timeAt } from "./composerLogic";
import { LOW_TIER_MS, STATE_LAYER, seekFrame, usePresence, whenVideoReady } from "./composerHooks";
import { FEED_FRAMES } from "./flags";
import { Skeleton, VideoSlot } from "./MediaStage";
import type { Draft } from "./types";

/** The selector over the filmstrip: 56×76. */
const SELECTOR_W = 56;

/** How often the filmstrip checks whether the creator has let go of the video. */
const WAIT_MS = 60;

/** The still that covers the preview while the strip is still being made: its longest edge. */
const STILL_EDGE = 560;

/** The "On your profile" tile: 48×60, drawn at twice that. */
const TILE_W = 48;

/**
 * The cover box's shape (create-v3 1.4 item 8): the whole frame, as the cover is captured, kept
 * between 9:20 and 16:9; before FEED_FRAMES, the stage's shape.
 */
export function coverBoxRatio(draft: Pick<Draft, "kind" | "media" | "aspect">): number {
  const clip = draft.media[0];
  if (!FEED_FRAMES || clip?.type !== "video" || !(clip.width > 0 && clip.height > 0)) {
    return stageRatio(draft);
  }
  return Math.min(VIDEO_STAGE_MAX, Math.max(VIDEO_STAGE_MIN, clip.width / clip.height));
}

/**
 * The cover picker (spec S8): a full-screen layer on black. The flow's video shows the chosen time
 * at the stage's shape; a selector is dragged along a filmstrip of 8 frames (5 on the low tier),
 * seeking at most once a frame, with `tick` on release. The selector is a slider for TalkBack and
 * the keyboard. Back and Done keep the time; the composer captures the full-size cover on close.
 *
 * The strip fills in frame by frame, and the selector works from the first touch: the frames are
 * made between the creator's drags (both use the one video), and a still of the chosen frame
 * covers the preview while they are.
 */
export function CoverPicker({
  open,
  draft,
  video,
  coverUrl,
  strips,
  lowTier,
  onTime,
  onClose,
}: {
  open: boolean;
  draft: Draft;
  video: HTMLVideoElement | null;
  /** The current cover, shown while the filmstrip is made. */
  coverUrl: string | null;
  /**
   * Filmstrip frames by clip, made once and kept while the composer is open (it revokes them).
   */
  strips: Map<string, string[]>;
  lowTier: boolean;
  /** The chosen time, on release (an edit: the cover changed). */
  onTime: (seconds: number) => void;
  onClose: () => void;
}) {
  const { mounted, shown } = usePresence(open, lowTier ? LOW_TIER_MS : 200);
  if (!mounted) return null;
  return (
    <CoverScreen
      open={open}
      shown={shown}
      draft={draft}
      video={video}
      coverUrl={coverUrl}
      strips={strips}
      lowTier={lowTier}
      onTime={onTime}
      onClose={onClose}
    />
  );
}

function CoverScreen({
  open,
  shown,
  draft,
  video,
  coverUrl,
  strips,
  lowTier,
  onTime,
  onClose,
}: {
  open: boolean;
  shown: boolean;
  draft: Draft;
  video: HTMLVideoElement | null;
  coverUrl: string | null;
  strips: Map<string, string[]>;
  lowTier: boolean;
  onTime: (seconds: number) => void;
  onClose: () => void;
}) {
  const clip = draft.media[0]?.type === "video" ? draft.media[0] : null;
  const duration =
    clip?.duration ?? (video && Number.isFinite(video.duration) ? video.duration : 0);
  const count = lowTier ? FILMSTRIP_FRAMES_LOW : FILMSTRIP_FRAMES;
  const [startAt] = useState(() => draft.coverAt ?? 0);
  const [time, setTime] = useState(startAt);
  const timeRef = useRef(startAt);
  const clipKey = clip?.key ?? null;
  // The frames made so far, in order.
  const [frames, setFrames] = useState<string[]>([]);
  // The strip is made and the video sits at the chosen time.
  const [stripDone, setStripDone] = useState(false);
  // The creator moved the selector before the strip was done.
  const [touched, setTouched] = useState(false);
  const touchedRef = useRef(false);
  // A still of the chosen frame covers the preview while the strip borrows the video.
  const [still, setStill] = useState(false);
  const stillDrawn = useRef(false);
  const stillRef = useRef<HTMLCanvasElement>(null);
  const [stripW, setStripW] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const seekQueued = useRef<number | null>(null);
  const seekBusy = useRef(false);
  const videoQueue = useRef<Promise<unknown>>(Promise.resolve());

  /** Runs `job` on the shared video once whatever is using it now has finished. */
  const onVideo = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = videoQueue.current.then(job, job);
    videoQueue.current = run.catch(() => undefined);
    return run;
  }, []);

  /** The selector moved: the strip pauses, and the preview shows the video again. */
  const choose = (at: number) => {
    timeRef.current = at;
    setTime(at);
    if (!touchedRef.current) {
      touchedRef.current = true;
      setTouched(true);
    }
    stillDrawn.current = false;
    setStill(false);
  };

  useEffect(() => pushThemeColor(THEME_COLORS.media), []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    titleRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const measure = () => setStripW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The filmstrip: made once per clip with sequential seeks, each frame shown as it is made, then
  // the video goes to the chosen time.
  useEffect(() => {
    if (!video || !clipKey || duration <= 0) return;
    const key = `${clipKey}:${count}`;
    let cancelled = false;
    /** Draws the frame the creator chose over the preview, once per pause in their dragging. */
    const holdStill = () => {
      const c = stillRef.current;
      if (stillDrawn.current || !touchedRef.current || !c || !video.videoWidth) return;
      const scale = Math.min(1, STILL_EDGE / Math.max(video.videoWidth, video.videoHeight));
      c.width = Math.round(video.videoWidth * scale);
      c.height = Math.round(video.videoHeight * scale);
      try {
        c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height);
        stillDrawn.current = true;
        setStill(true);
      } catch {
        // No still: the preview shows the strip's seeks for a moment.
      }
    };
    (async () => {
      video.pause();
      await whenVideoReady(video);
      const kept = strips.get(key);
      if (kept) setFrames(kept);
      else {
        const urls: string[] = [];
        for (const at of filmstripTimes(duration, count)) {
          // The creator has the video (a drag, or its seek still on its way): wait for them.
          while (!cancelled && (dragging.current !== null || seekBusy.current)) {
            await new Promise((r) => setTimeout(r, WAIT_MS));
          }
          if (cancelled) break;
          const blob = await onVideo(async () => {
            if (touchedRef.current && !stillDrawn.current) {
              // The still is the creator's frame: its seek lands before it is drawn.
              await seekFrame(video, timeRef.current);
              holdStill();
            }
            // Seeked here first, so the frame grab doesn't wait on a frame callback.
            await seekFrame(video, at);
            return filmstripFrame(video, at);
          });
          urls.push(blob ? URL.createObjectURL(blob) : "");
          if (!cancelled) setFrames([...urls]);
        }
        if (cancelled) {
          urls.forEach((u) => u && URL.revokeObjectURL(u));
          return;
        }
        strips.set(key, urls);
      }
      if (cancelled) return;
      await onVideo(() => seekFrame(video, timeRef.current));
      if (cancelled) return;
      stillDrawn.current = false;
      setStill(false);
      setStripDone(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [video, clipKey, duration, count, strips, onVideo]);

  /**
   * Seeks the preview while dragging: at most one seek in flight and one per frame, the latest wish
   * wins. A frame the strip is making finishes first.
   */
  const seek = (at: number) => {
    if (!video) return;
    seekQueued.current = at;
    if (seekBusy.current) return;
    seekBusy.current = true;
    const run = async () => {
      while (seekQueued.current !== null) {
        const next = seekQueued.current;
        seekQueued.current = null;
        await onVideo(() => seekFrame(video, next, 500));
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      seekBusy.current = false;
    };
    void run();
  };

  const timeFromPointer = (e: ReactPointerEvent) => {
    const r = stripRef.current?.getBoundingClientRect();
    if (!r) return time;
    return timeAt(e.clientX - r.left, r.width, duration);
  };

  const release = (at: number) => {
    haptic("tick");
    onTime(at);
  };

  const ratio = coverBoxRatio(draft);
  const fit = FEED_FRAMES ? "contain" : stageFit(draft.kind);
  // A Reel taller than Home's 4:5: the part Home shows is outlined, the rest dimmed.
  const homeWindow =
    FEED_FRAMES && draft.kind === "Reel" && ratio < HOME_MIN && differs(ratio, HOME_MIN);
  const pos = positionOf(time, stripW, duration);
  const selectorLeft = Math.max(0, Math.min(stripW - SELECTOR_W, pos - SELECTOR_W / 2));
  const fade = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-opacity duration-200 ease-standard";
  // The video shows once the strip is done or the creator has moved the selector.
  const ready = stripDone || touched;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="composer-cover-title"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      className={cn(
        "fixed inset-0 z-[80] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-black motion-reduce:transition-none",
        fade,
        shown ? "opacity-100" : "opacity-0",
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-1">
        <button
          type="button"
          aria-label={t("composer.back.a11y")}
          onClick={onClose}
          className={cn(
            "relative grid h-12 w-12 place-items-center rounded-full",
            FOCUS,
            STATE_LAYER,
          )}
        >
          <ArrowLeft className="h-6 w-6" aria-hidden />
        </button>
        <h2
          ref={titleRef}
          id="composer-cover-title"
          tabIndex={-1}
          className="font-display text-lg font-bold leading-6 outline-none"
        >
          {t("cover.title")}
        </h2>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pt-6">
        <div
          className={cn(
            "relative shrink-0 overflow-hidden rounded-xl",
            FEED_FRAMES ? "bg-black" : "w-[280px] max-w-full bg-surface",
          )}
          // The box keeps the clip's shape at every screen height: no max-height, so it never
          // distorts (it was 280×422 for 9:16 at 844 tall).
          style={
            FEED_FRAMES
              ? {
                  aspectRatio: `${ratio}`,
                  width: `min(280px, 100%, calc(min(50dvh, 420px) * ${Number(ratio.toFixed(4))}))`,
                }
              : { aspectRatio: `${ratio}`, maxHeight: "50dvh" }
          }
        >
          {coverUrl && !ready && (
            <img
              src={coverUrl}
              alt=""
              className={cn(
                "absolute inset-0 h-full w-full",
                fit === "cover" ? "object-cover" : "object-contain",
              )}
            />
          )}
          <VideoSlot
            video={video}
            active={open}
            fit={fit}
            className={cn("h-full w-full", !ready && "opacity-0")}
          />
          <canvas
            ref={stillRef}
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 h-full w-full",
              fit === "cover" ? "object-cover" : "object-contain",
              !still && "invisible",
            )}
          />
          {homeWindow && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2"
              style={{
                aspectRatio: `${HOME_MIN}`,
                // The 1 px white/80 frame and the dimmed outside in one shadow list.
                boxShadow: "0 0 0 1px rgb(255 255 255 / 0.8), 0 0 0 9999px rgb(0 0 0 / 0.5)",
              }}
            >
              <span className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-black/70 px-2 py-0.5 text-[12px] font-semibold leading-4 text-white ring-1 ring-inset ring-white/30">
                {t("preview.homeWindow")}
              </span>
            </div>
          )}
        </div>

        {FEED_FRAMES && (
          <ProfileTile video={video} coverUrl={coverUrl} timeRef={timeRef} ready={ready} />
        )}

        <div className={cn(FEED_FRAMES ? "mt-6" : "mt-8", "w-full max-w-[358px]")}>
          <div
            ref={stripRef}
            className="relative h-16 w-full touch-none select-none"
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              sliderRef.current?.focus({ preventScroll: true });
              e.currentTarget.setPointerCapture(e.pointerId);
              dragging.current = e.pointerId;
              const at = timeFromPointer(e);
              choose(at);
              seek(at);
            }}
            onPointerMove={(e) => {
              if (dragging.current !== e.pointerId) return;
              const at = timeFromPointer(e);
              choose(at);
              seek(at);
            }}
            onPointerUp={(e) => {
              if (dragging.current !== e.pointerId) return;
              dragging.current = null;
              const at = timeFromPointer(e);
              choose(at);
              seek(at);
              release(at);
            }}
            onPointerCancel={() => {
              dragging.current = null;
            }}
          >
            <div className="flex h-16 w-full overflow-hidden rounded-sm bg-surface">
              {Array.from({ length: count }, (_, i) => (
                <div key={i} className="h-full min-w-0 flex-1">
                  {frames[i] ? (
                    <img
                      src={frames[i]}
                      alt=""
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  ) : i < frames.length ? (
                    <div className="h-full w-full bg-surface-elevated" />
                  ) : (
                    <Skeleton lowTier={lowTier} className="h-full w-full bg-surface-elevated" />
                  )}
                </div>
              ))}
            </div>
            <div
              ref={sliderRef}
              role="slider"
              tabIndex={0}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration * 10) / 10}
              aria-valuenow={Math.round(time * 10) / 10}
              aria-valuetext={t("cover.a11y", { time: formatDuration(time) })}
              aria-label={t("cover.title")}
              onKeyDown={(e) => {
                const next = coverKeyStep(e.key, time, duration, count);
                if (next === null) return;
                e.preventDefault();
                choose(next);
                seek(next);
                release(next);
              }}
              className={cn(
                "absolute -top-1.5 h-[76px] rounded-sm ring-2 ring-white",
                FOCUS,
                !ready && "opacity-40",
              )}
              style={{ width: SELECTOR_W, transform: `translateX(${selectorLeft}px)` }}
            />
          </div>
          <p className="mt-4 text-center text-[13px] leading-[18px] text-muted-foreground">
            {t("cover.hint")}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 justify-end bg-popover px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
        <button
          type="button"
          onClick={onClose}
          className={cn(
            "relative h-12 rounded-full px-6 text-[15px] font-bold text-white",
            SEGMENT_ON,
            FOCUS,
            STATE_LAYER,
          )}
        >
          {t("cover.done")}
        </button>
      </div>
    </div>
  );
}

/**
 * "On your profile" (1.4 item 8): the 4:5 grid cut of the chosen cover, 48×60, so the creator sees
 * what their profile tile will be. Drawn from the video each time it lands on the chosen frame (the
 * filmstrip's own seeks are skipped); the current cover until then.
 */
function ProfileTile({
  video,
  coverUrl,
  timeRef,
  ready,
}: {
  video: HTMLVideoElement | null;
  coverUrl: string | null;
  timeRef: { current: number };
  ready: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  const tile = tileFrame().ratio;
  const tileH = Math.round(TILE_W / tile);

  useEffect(() => {
    const c = canvasRef.current;
    if (!video || !c) return;
    const draw = () => {
      if (!ready || !video.videoWidth || Math.abs(video.currentTime - timeRef.current) > 0.15) {
        return;
      }
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      // The centred cut at the tile's shape, as the grid's object-cover shows it.
      const sw = vw / vh > tile ? vh * tile : vw;
      const sh = vw / vh > tile ? vh : vw / tile;
      c.width = TILE_W * 2;
      c.height = tileH * 2;
      try {
        c.getContext("2d")?.drawImage(
          video,
          (vw - sw) / 2,
          (vh - sh) / 2,
          sw,
          sh,
          0,
          0,
          c.width,
          c.height,
        );
        setDrawn(true);
      } catch {
        // A frame the canvas can't read: the cover stays.
      }
    };
    draw();
    video.addEventListener("seeked", draw);
    video.addEventListener("loadeddata", draw);
    return () => {
      video.removeEventListener("seeked", draw);
      video.removeEventListener("loadeddata", draw);
    };
  }, [video, timeRef, ready, tile, tileH]);

  return (
    <div className="mt-3 flex items-center gap-3">
      <div
        className="relative shrink-0 overflow-hidden rounded-md bg-surface ring-1 ring-inset ring-white/15"
        style={{ width: TILE_W, height: tileH }}
      >
        {coverUrl && !drawn && (
          <img src={coverUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        )}
        <canvas
          ref={canvasRef}
          aria-hidden
          className={cn("absolute inset-0 h-full w-full", !drawn && "invisible")}
        />
      </div>
      <p className="text-[13px] leading-[18px] text-muted-foreground">{t("cover.profile")}</p>
    </div>
  );
}

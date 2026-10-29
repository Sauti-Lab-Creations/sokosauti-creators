import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import {
  FILMSTRIP_FRAMES,
  FILMSTRIP_FRAMES_LOW,
  filmstripFrame,
  filmstripTimes,
} from "@/lib/create/cover";
import { cn } from "@/lib/utils";
import { FOCUS, SEGMENT_ON } from "@/components/collab/ui";
import { formatDuration, t } from "./copy";
import { coverKeyStep, positionOf, stageFit, stageRatio, timeAt } from "./composerLogic";
import { LOW_TIER_MS, STATE_LAYER, seekFrame, usePresence, whenVideoReady } from "./composerHooks";
import { VideoSlot } from "./MediaStage";
import type { Draft } from "./types";

/** The selector over the filmstrip: 56×76. */
const SELECTOR_W = 56;

/**
 * The cover picker (spec S8): a full-screen layer on black. The flow's video shows the chosen time
 * at the stage's shape; a selector is dragged along a filmstrip of 8 frames (5 on the low tier),
 * seeking at most once a frame, with `tick` on release. The selector is a slider for TalkBack and
 * the keyboard. Back and Done keep the time; the composer captures the full-size cover on close.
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
  const clipKey = clip?.key ?? null;
  // Null until the strip is made and the video sits at the cover time.
  const [frames, setFrames] = useState<string[] | null>(null);
  const [stripW, setStripW] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const seekQueued = useRef<number | null>(null);
  const seekBusy = useRef(false);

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

  // The filmstrip: made once per clip with sequential seeks, then the video goes to the cover time.
  useEffect(() => {
    if (!video || !clipKey || duration <= 0) return;
    const key = `${clipKey}:${count}`;
    let cancelled = false;
    (async () => {
      video.pause();
      await whenVideoReady(video);
      if (!strips.has(key)) {
        const urls: string[] = [];
        for (const at of filmstripTimes(duration, count)) {
          if (cancelled) break;
          // Seeked here first, so the frame grab doesn't wait on a frame callback.
          await seekFrame(video, at);
          const blob = await filmstripFrame(video, at);
          urls.push(blob ? URL.createObjectURL(blob) : "");
        }
        if (cancelled) {
          urls.forEach((u) => u && URL.revokeObjectURL(u));
          return;
        }
        strips.set(key, urls);
      }
      if (cancelled) return;
      await seekFrame(video, startAt);
      if (!cancelled) setFrames(strips.get(key) ?? []);
    })();
    return () => {
      cancelled = true;
    };
  }, [video, clipKey, duration, count, startAt, strips]);

  /**
   * Seeks the preview while dragging: at most one seek in flight and one per frame, the latest wish
   * wins.
   */
  const seek = (at: number) => {
    if (!video || !frames) return;
    seekQueued.current = at;
    if (seekBusy.current) return;
    seekBusy.current = true;
    const run = async () => {
      while (seekQueued.current !== null) {
        const next = seekQueued.current;
        seekQueued.current = null;
        await seekFrame(video, next, 500);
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

  const ratio = stageRatio(draft);
  const pos = positionOf(time, stripW, duration);
  const selectorLeft = Math.max(0, Math.min(stripW - SELECTOR_W, pos - SELECTOR_W / 2));
  const fade = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-opacity duration-200 ease-standard";
  const ready = !!frames;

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
          className="relative w-[280px] max-w-full shrink-0 overflow-hidden rounded-xl bg-surface"
          style={{ aspectRatio: `${ratio}`, maxHeight: "50dvh" }}
        >
          {coverUrl && !ready && (
            <img
              src={coverUrl}
              alt=""
              className={cn(
                "absolute inset-0 h-full w-full",
                stageFit(draft.kind) === "cover" ? "object-cover" : "object-contain",
              )}
            />
          )}
          <VideoSlot
            video={video}
            active={open}
            fit={stageFit(draft.kind)}
            className={cn("h-full w-full", !ready && "opacity-0")}
          />
        </div>

        <div className="mt-8 w-full max-w-[358px]">
          <div
            ref={stripRef}
            className="relative h-16 w-full touch-none select-none"
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (!ready) return;
              sliderRef.current?.focus({ preventScroll: true });
              e.currentTarget.setPointerCapture(e.pointerId);
              dragging.current = e.pointerId;
              const at = timeFromPointer(e);
              setTime(at);
              seek(at);
            }}
            onPointerMove={(e) => {
              if (dragging.current !== e.pointerId) return;
              const at = timeFromPointer(e);
              setTime(at);
              seek(at);
            }}
            onPointerUp={(e) => {
              if (dragging.current !== e.pointerId) return;
              dragging.current = null;
              const at = timeFromPointer(e);
              setTime(at);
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
                  {frames?.[i] ? (
                    <img
                      src={frames[i]}
                      alt=""
                      draggable={false}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="h-full w-full bg-surface-elevated" />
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
              aria-disabled={!ready || undefined}
              onKeyDown={(e) => {
                if (!ready) return;
                const next = coverKeyStep(e.key, time, duration, count);
                if (next === null) return;
                e.preventDefault();
                setTime(next);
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

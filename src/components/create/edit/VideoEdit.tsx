// The Edit layer for a Reel or a Video (create-v3 5.3 and 5.7, VIDEO_TRIM): Trim and Sound over
// the flow's one <video>, on black. One history entry for the layer (R8): switching tabs adds none.
// Back and Done keep the changes. The trim and Sound off are made into the posted file after Post
// (5.11); here the video loops inside the range, muted, with a playhead on the filmstrip.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Scissors, Volume2, VolumeX } from "lucide-react";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
import {
  FILMSTRIP_FRAMES,
  FILMSTRIP_FRAMES_LOW,
  filmstripFrame,
  filmstripTimes,
} from "@/lib/create/cover";
import {
  draftVideo,
  kindFixed,
  kindForLength,
  trimCap,
  type VideoFacts,
} from "@/lib/create/videoEdit";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { fitWindow, stageRatio } from "@/components/create/composerLogic";
import {
  EASE_DECEL,
  STATE_LAYER,
  seekFrame,
  whenVideoReady,
} from "@/components/create/composerHooks";
import { t } from "@/components/create/copy";
import { CHIP, VideoSlot } from "@/components/create/MediaStage";
import type { Draft, EditTab, Trim } from "@/components/create/types";
import { SoundPanel } from "./SoundPanel";
import { TrimPanel } from "./TrimPanel";

export type VideoEditProps = {
  /** The layer is open (it stays mounted while it animates out). */
  open: boolean;
  shown: boolean;
  draft: Draft;
  tab: EditTab;
  /** What the support check learnt (keyframes, sound); null shows nothing to edit. */
  facts: VideoFacts | null;
  video: HTMLVideoElement | null;
  /** Filmstrip frames by clip, made once and kept while the composer is open (it revokes them). */
  strips: Map<string, string[]>;
  lowTier: boolean;
  onTab: (tab: EditTab) => void;
  /** The range to keep, Start on a keyframe (SET_TRIM). */
  onTrim: (range: Trim) => void;
  onMute: (on: boolean) => void;
  onClose: () => void;
};

const TABS: { key: "trim" | "sound"; icon: typeof Scissors }[] = [
  { key: "trim", icon: Scissors },
  { key: "sound", icon: Volume2 },
];

export function VideoEditScreen({
  open,
  shown,
  draft,
  tab,
  facts,
  video,
  strips,
  lowTier,
  onTab,
  onTrim,
  onMute,
  onClose,
}: VideoEditProps) {
  const clip = draftVideo(draft);
  const duration = clip?.duration ?? facts?.duration ?? 0;
  const committed: Trim = draft.trim ?? { start: 0, end: duration };
  // A handle being dragged shows here before it is committed.
  const [live, setLive] = useState<Trim | null>(null);
  const range = live ?? committed;
  const current: "trim" | "sound" = tab === "sound" ? "sound" : "trim";
  const count = lowTier ? FILMSTRIP_FRAMES_LOW : FILMSTRIP_FRAMES;
  const cap = trimCap(draft, duration);
  const length = range.end - range.start;
  const dest = kindFixed(draft)
    ? draft.kind === "Reel"
      ? "reel"
      : "video"
    : kindForLength(length) === "Reel"
      ? "reel"
      : "video";

  const titleRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState({ w: 0, h: 0 });
  const [said, setSaid] = useState("");
  const [frames, setFrames] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [scrubAt, setScrubAt] = useState<number | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const seekWanted = useRef<number | null>(null);
  const seekBusy = useRef(false);

  /** Runs `job` on the shared video once whatever is using it now has finished. */
  const onVideo = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(job, job);
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  useEffect(() => pushThemeColor(THEME_COLORS.media), []);

  // Focus on the title as it opens; the composer puts it back on the tool that opened it when it
  // closes (the composer is inert behind this, so the opener can't be read here).
  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const measure = () => setCanvas({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The filmstrip of the whole clip: made once per clip with sequential seeks, kept for the
  // composer, then the video plays the range.
  const clipKey = clip?.key ?? null;
  useEffect(() => {
    if (!video || !clipKey || duration <= 0) return;
    let cancelled = false;
    const key = `${clipKey}:trim:${count}`;
    (async () => {
      video.pause();
      video.muted = true;
      await whenVideoReady(video);
      const kept = strips.get(key);
      if (kept) setFrames(kept);
      else {
        const urls: string[] = [];
        for (const at of filmstripTimes(duration, count)) {
          if (cancelled) break;
          const blob = await onVideo(async () => {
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
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [video, clipKey, duration, count, strips, onVideo]);

  // While a handle is held the canvas shows its frame: one seek in flight, the latest wish wins.
  const scrub = useCallback(
    (at: number | null) => {
      setScrubAt(at);
      if (at === null || !video) return;
      video.pause();
      seekWanted.current = at;
      if (seekBusy.current) return;
      seekBusy.current = true;
      void (async () => {
        while (seekWanted.current !== null) {
          const next = seekWanted.current;
          seekWanted.current = null;
          await onVideo(() => seekFrame(video, next, 500));
        }
        seekBusy.current = false;
      })();
    },
    [video, onVideo],
  );

  // The range loops, muted, with the playhead following each frame shown.
  const loopStart = committed.start;
  const loopEnd = committed.end;
  useEffect(() => {
    if (!video || !ready || scrubAt !== null) return;
    let stopped = false;
    let handle = 0;
    // The playhead element as it is when the loop stops (it is hidden then, not when it started).
    const head = playheadRef;
    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (h: number) => void;
    };
    const place = () => {
      const el = playheadRef.current;
      if (!el) return;
      const x0 = Number(el.dataset.x0 ?? 0);
      const x1 = Number(el.dataset.x1 ?? 0);
      const f = loopEnd > loopStart ? (video.currentTime - loopStart) / (loopEnd - loopStart) : 0;
      el.style.left = `${x0 + Math.max(0, Math.min(1, f)) * (x1 - x0) - 1}px`;
      el.style.opacity = "1";
    };
    const tickFrame = () => {
      if (stopped) return;
      if (video.currentTime >= loopEnd - 0.04 || video.currentTime < loopStart - 0.25) {
        video.currentTime = loopStart;
      }
      place();
      if (v.requestVideoFrameCallback) handle = v.requestVideoFrameCallback(tickFrame);
    };
    const onTime = () => tickFrame();
    void onVideo(async () => {
      if (stopped) return;
      await seekFrame(video, loopStart);
      if (stopped) return;
      video.muted = true;
      video.loop = true;
      await video.play().catch(() => {});
      if (v.requestVideoFrameCallback) handle = v.requestVideoFrameCallback(tickFrame);
      else video.addEventListener("timeupdate", onTime);
    });
    return () => {
      stopped = true;
      if (handle && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(handle);
      video.removeEventListener("timeupdate", onTime);
      video.pause();
      if (head.current) head.current.style.opacity = "0";
    };
  }, [video, ready, scrubAt, loopStart, loopEnd, onVideo]);

  if (!clip) return null;
  const ratio = stageRatio(draft);
  const box = fitWindow(canvas.w, canvas.h, ratio, 16);
  const title = draft.kind === "Reel" ? t("edit.title.reel") : t("edit.title.video");

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = TABS.findIndex((x) => x.key === current);
    const next = TABS[(at + step + TABS.length) % TABS.length].key;
    onTab(next);
    requestAnimationFrame(() =>
      tabsRef.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus(),
    );
  };

  const motion = lowTier
    ? "transition-opacity duration-[120ms]"
    : "transition-[opacity,transform] duration-300 motion-reduce:transition-opacity motion-reduce:duration-[120ms]";
  const rise = lowTier ? "" : "translate-y-full motion-reduce:translate-y-0";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="composer-edit-title"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onClose();
      }}
      style={{ transitionTimingFunction: lowTier ? "linear" : EASE_DECEL }}
      className={cn(
        "fixed inset-0 z-[80] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-black text-white",
        motion,
        shown ? "translate-y-0 opacity-100" : cn("opacity-0", rise),
      )}
    >
      <div className="flex h-14 shrink-0 items-center gap-1 px-1">
        <button
          type="button"
          aria-label={t("edit.back.a11y")}
          onClick={onClose}
          className={cn(
            "relative grid h-12 w-12 shrink-0 place-items-center rounded-full",
            FOCUS,
            STATE_LAYER,
          )}
        >
          <ArrowLeft className="h-6 w-6" aria-hidden />
        </button>
        <h2
          ref={titleRef}
          id="composer-edit-title"
          tabIndex={-1}
          className="min-w-0 flex-1 truncate font-display text-lg font-bold leading-6 outline-none"
        >
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className={cn(
            "relative mr-1 h-12 min-w-16 shrink-0 rounded-full px-3 text-[15px] font-bold leading-5 text-primary",
            FOCUS,
            STATE_LAYER,
          )}
        >
          {t("edit.done")}
        </button>
      </div>

      <div ref={canvasRef} className="relative min-h-0 flex-1 select-none">
        {box.w > 0 && (
          <div
            className="absolute overflow-hidden rounded-xl bg-black"
            style={{
              left: (canvas.w - box.w) / 2,
              top: (canvas.h - box.h) / 2,
              width: box.w,
              height: box.h,
            }}
          >
            <VideoSlot video={video} active={open} fit="contain" className="h-full w-full" />
            {draft.mute && (
              <span aria-hidden className={cn(CHIP, "absolute bottom-3 right-3")}>
                <VolumeX className="h-3.5 w-3.5 shrink-0" />
                {t("stage.muted")}
              </span>
            )}
          </div>
        )}
      </div>

      <div
        id="composer-edit-panel"
        role="tabpanel"
        aria-labelledby={`composer-edit-tab-${current}`}
        key={current}
        className={cn(
          "max-h-[168px] shrink-0 overflow-y-auto",
          lowTier ? "duration-[120ms]" : "duration-150",
          "animate-in fade-in-0 motion-reduce:animate-none",
        )}
      >
        {current === "trim" && facts && duration > 0 && (
          <TrimPanel
            range={range}
            duration={duration}
            keyframes={facts.keyframes}
            cap={cap}
            dest={dest}
            frames={frames}
            count={count}
            lowTier={lowTier}
            playheadRef={playheadRef}
            onRange={setLive}
            onScrub={scrub}
            onCommit={(r) => {
              setLive(null);
              onTrim(r);
            }}
            announce={setSaid}
          />
        )}
        {current === "sound" && (
          <SoundPanel mute={!!draft.mute} hasAudio={!!facts?.hasAudio} onMute={onMute} />
        )}
      </div>

      <div
        ref={tabsRef}
        role="tablist"
        aria-label={t("edit.tabs.a11y")}
        onKeyDown={onTabKey}
        className="flex shrink-0 border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ key, icon: Icon }) => {
          const on = key === current;
          const Shown = key === "sound" && draft.mute ? VolumeX : Icon;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              id={`composer-edit-tab-${key}`}
              data-tab={key}
              aria-selected={on}
              aria-controls="composer-edit-panel"
              tabIndex={on ? 0 : -1}
              onClick={() => {
                if (!on) onTab(key);
              }}
              className={cn(
                "relative flex h-14 min-w-12 flex-1 flex-col items-center justify-center gap-0.5",
                on ? "text-foreground" : "text-white/60",
                STATE_LAYER,
                FOCUS,
              )}
            >
              {on && (
                <span
                  aria-hidden
                  className="absolute inset-x-6 top-0 h-[3px] rounded-b-full bg-foreground"
                />
              )}
              <Shown className="h-6 w-6" strokeWidth={1.75} aria-hidden />
              <span className="text-[12px] font-semibold leading-4">
                {key === "trim" ? t("edit.tab.trim") : t("edit.tab.sound")}
              </span>
            </button>
          );
        })}
      </div>

      <div aria-live="polite" className="sr-only">
        {said}
      </div>
    </div>
  );
}

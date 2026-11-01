import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { haptic } from "@/lib/android/haptics";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { t } from "@/components/create/copy";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { Skeleton } from "@/components/create/MediaStage";
import type { Trim } from "@/components/create/types";
import {
  END_STEP_SECONDS,
  formatTrimTime,
  nextKeyframe,
  prevKeyframe,
  tenth,
} from "@/lib/create/videoEdit";
import {
  HANDLE_W,
  dragEnd,
  dragStart,
  endKey,
  releaseStart,
  startKey,
  stripTime,
  stripX,
  type TrimLimit,
} from "./trimLogic";

type Handle = "start" | "end";

/** Fine-tune and reset buttons: 48 px tall, text 13/18. */
const FINE = cn(
  "relative inline-flex h-12 min-w-12 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-2 text-[13px] font-semibold leading-[18px] text-white disabled:opacity-40 min-[380px]:px-3",
  FOCUS,
  STATE_LAYER,
);

/**
 * The Trim tab (create-v3 5.7): the readout and where the post goes, a filmstrip of the whole clip
 * with a Start and an End handle (sliders for TalkBack and keys), the range bright and the rest
 * dimmed, a playhead looping inside the range, and the fine-tune row: Start's earlier and later
 * cut, End ∓0.1 s, Reset. Start always lands on a keyframe: let go, it moves forward to the next
 * one (120 ms, instant with reduced motion), ticks, and says where it starts. At least 1 s; at most
 * 90 s as a Reel (the handle stops, ticks and says why).
 */
export function TrimPanel({
  range,
  duration,
  keyframes,
  cap,
  dest,
  frames,
  count,
  lowTier,
  playheadRef,
  onRange,
  onScrub,
  onCommit,
  announce,
}: {
  /** The range shown (the draft's, or a handle being dragged). */
  range: Trim;
  duration: number;
  keyframes: readonly number[];
  /** The longest the range may be. */
  cap: number;
  /** Where the post goes at this length. */
  dest: "reel" | "video";
  /** The filmstrip's frames made so far, in order ("" for one that couldn't be drawn). */
  frames: string[];
  count: number;
  lowTier: boolean;
  /** The 2 px playhead, moved by the screen's playback (no re-render per frame). */
  playheadRef: RefObject<HTMLDivElement | null>;
  /** The range as a handle moves (the readout and the canvas follow). */
  onRange: (range: Trim) => void;
  /** A handle is held at `t` (the canvas shows that frame), or let go (null). */
  onScrub: (t: number | null) => void;
  /** The range to keep, Start on a keyframe. */
  onCommit: (range: Trim) => void;
  /** Says something politely. */
  announce: (text: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const drag = useRef<{ handle: Handle; id: number; dx: number; limit: TrimLimit } | null>(null);
  // Start moving to its keyframe after a release: its position eases there (120 ms).
  const [snapping, setSnapping] = useState(false);

  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!snapping) return;
    const timer = setTimeout(() => setSnapping(false), 140);
    return () => clearTimeout(timer);
  }, [snapping]);

  const inner = Math.max(0, width - HANDLE_W * 2);
  const x0 = HANDLE_W + stripX(range.start, inner, duration);
  const x1 = HANDLE_W + stripX(range.end, inner, duration);
  const length = range.end - range.start;

  /** A limit reached: tick and say why, once per gesture. */
  const hit = (limit: TrimLimit) => {
    if (!limit) return;
    haptic("tick");
    announce(limit === "min" ? t("trim.min") : t("trim.reelMax"));
  };

  /** Commits a range; Start is snapped to its keyframe first, spoken if it moved there. */
  const commitStart = (want: number, base: Trim) => {
    const next = releaseStart(want, base, keyframes, duration, cap);
    if (Math.abs(next.start - want) > 0.001) setSnapping(true);
    haptic("tick");
    announce(t("trim.snapped", { time: formatTrimTime(next.start) }));
    onRange(next);
    onCommit(next);
  };

  const timeAtPointer = (clientX: number, dx: number) => {
    const r = stripRef.current?.getBoundingClientRect();
    if (!r) return 0;
    return stripTime(clientX - r.left - HANDLE_W - dx, inner, duration);
  };

  const onDown = (handle: Handle) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = stripRef.current?.getBoundingClientRect();
    // Where on the handle it was taken: the range edge doesn't jump to the finger.
    const edge = (r?.left ?? 0) + (handle === "start" ? x0 : x1);
    drag.current = { handle, id: e.pointerId, dx: e.clientX - edge, limit: null };
    onScrub(handle === "start" ? range.start : range.end);
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const at = timeAtPointer(e.clientX, d.dx);
    const moved =
      d.handle === "start" ? dragStart(at, range, cap) : dragEnd(at, range, duration, cap);
    if (moved.limit !== d.limit) {
      hit(moved.limit);
      d.limit = moved.limit;
    }
    const next =
      d.handle === "start"
        ? { start: moved.value, end: range.end }
        : { start: range.start, end: moved.value };
    onRange(next);
    onScrub(moved.value);
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    onScrub(null);
    if (d.handle === "start") commitStart(range.start, range);
    else {
      const next = { start: range.start, end: tenth(range.end) };
      onRange(next);
      onCommit(next);
    }
  };

  const onCancel = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    onScrub(null);
    if (d.handle === "start") commitStart(range.start, range);
    else onCommit(range);
  };

  const onKey = (handle: Handle) => (e: KeyboardEvent<HTMLDivElement>) => {
    const moved =
      handle === "start"
        ? startKey(e.key, range, keyframes, cap)
        : endKey(e.key, range, duration, cap);
    if (!moved) return;
    e.preventDefault();
    hit(moved.limit);
    if (moved.limit) return;
    if (handle === "start") commitStart(moved.value, range);
    else {
      const next = { start: range.start, end: moved.value };
      onRange(next);
      onCommit(next);
    }
  };

  const earlier = prevKeyframe(range.start, keyframes);
  const later = nextKeyframe(range.start, keyframes);
  const atWhole = range.start <= 0.001 && range.end >= Math.min(duration, cap) - 0.001;
  const fineEnd = (step: number) => {
    const moved = dragEnd(tenth(range.end + step), range, duration, cap);
    hit(moved.limit);
    if (Math.abs(moved.value - range.end) < 0.001) return;
    const next = { start: range.start, end: moved.value };
    onRange(next);
    onCommit(next);
  };
  const fineStart = (k: number | null) => {
    if (k === null) return;
    const moved = startKey(k < range.start ? "ArrowLeft" : "ArrowRight", range, keyframes, cap);
    if (!moved) return;
    hit(moved.limit);
    if (!moved.limit) commitStart(moved.value, range);
  };

  const handleClass = (h: Handle) =>
    cn(
      // 24 wide, 56 tall, with a 48 px hit area; the grip says it can be moved.
      "absolute top-0 grid h-14 touch-none place-items-center bg-white text-black outline-none",
      "before:absolute before:-inset-x-3 before:inset-y-0 before:content-['']",
      "focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-black",
      h === "start" ? "rounded-l-md" : "rounded-r-md",
      h === "start" && snapping && "transition-[left] duration-[120ms] ease-standard",
      "motion-reduce:transition-none",
    );

  return (
    <div className="px-4 pb-2 pt-2">
      <div className="flex min-h-6 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="text-[13px] font-semibold tabular-nums leading-[18px]">
          {t("trim.range", {
            start: formatTrimTime(range.start),
            end: formatTrimTime(range.end),
            length: formatTrimTime(length),
          })}
        </p>
        <p className="text-[12px] leading-4 text-white/70">
          {dest === "reel" ? t("trim.dest.reel") : t("trim.dest.video")}
        </p>
      </div>

      <div
        ref={stripRef}
        role="group"
        aria-label={t("trim.a11y")}
        className="relative mt-2 h-14 w-full select-none"
        onMouseDown={(e) => e.preventDefault()}
      >
        <div
          className="absolute inset-y-0 flex overflow-hidden bg-surface"
          style={{ left: HANDLE_W, right: HANDLE_W }}
        >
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
        {/* Outside the range: dimmed. Inside: framed in white above and below. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 bg-black/60"
          style={{ left: HANDLE_W, width: Math.max(0, x0 - HANDLE_W) }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 bg-black/60"
          style={{ left: x1, width: Math.max(0, width - HANDLE_W - x1) }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 border-y-2 border-white"
          style={{ left: x0, width: Math.max(0, x1 - x0) }}
        />
        <div
          ref={playheadRef}
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-0.5 rounded-full bg-white shadow-[0_0_2px_rgb(0_0_0/0.8)]"
          style={{ left: x0, opacity: 0 }}
          data-x0={x0}
          data-x1={x1}
        />
        {(["start", "end"] as const).map((h) => {
          const value = h === "start" ? range.start : range.end;
          return (
            <div
              key={h}
              role="slider"
              tabIndex={0}
              aria-label={h === "start" ? t("trim.start.a11y") : t("trim.end.a11y")}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration * 10) / 10}
              aria-valuenow={Math.round(value * 10) / 10}
              aria-valuetext={t("trim.vt", {
                handle: h === "start" ? t("trim.start.a11y") : t("trim.end.a11y"),
                n: Math.round(value * 10) / 10,
              })}
              data-handle={h}
              onPointerDown={onDown(h)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onCancel}
              onKeyDown={onKey(h)}
              className={handleClass(h)}
              style={{ left: h === "start" ? x0 - HANDLE_W : x1, width: HANDLE_W }}
            >
              <span aria-hidden className="h-4 w-0.5 rounded-full bg-black/70" />
            </div>
          );
        })}
      </div>

      <div className="scrollbar-hide -mx-1 mt-1 flex h-12 items-center gap-0.5 overflow-x-auto">
        <div role="group" aria-label={t("trim.start.a11y")} className="flex shrink-0">
          <button
            type="button"
            disabled={earlier === null}
            onClick={() => fineStart(earlier)}
            className={FINE}
          >
            {t("trim.earlierCut")}
          </button>
          <button
            type="button"
            disabled={later === null}
            onClick={() => fineStart(later)}
            className={FINE}
          >
            {t("trim.laterCut")}
          </button>
        </div>
        <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-white/20" />
        <div role="group" aria-label={t("trim.end.a11y")} className="flex shrink-0">
          <button
            type="button"
            aria-label={t("trim.endEarlier.a11y")}
            onClick={() => fineEnd(-END_STEP_SECONDS)}
            className={cn(FINE, "tabular-nums")}
          >
            {t("trim.endEarlier")}
          </button>
          <button
            type="button"
            aria-label={t("trim.endLater.a11y")}
            onClick={() => fineEnd(END_STEP_SECONDS)}
            className={cn(FINE, "tabular-nums")}
          >
            {t("trim.endLater")}
          </button>
        </div>
        <button
          type="button"
          disabled={atWhole}
          onClick={() => {
            haptic("tick");
            const next = { start: 0, end: Math.min(duration, cap) };
            onRange(next);
            onCommit(next);
          }}
          className={cn(FINE, "ml-auto text-primary")}
        >
          {t("trim.reset")}
        </button>
      </div>
    </div>
  );
}

// The Trim panel's rules (create-v3 5.7), pure so they are tested in node
// (tests/create/videoEdit.test.ts): where a handle sits on the filmstrip, how far a drag may take
// it, where Start lands when it is let go (a keyframe), and what each key does.
import {
  END_STEP_SECONDS,
  TRIM_MIN_SECONDS,
  nextKeyframe,
  prevKeyframe,
  snapStart,
  tenth,
} from "@/lib/create/videoEdit";
import type { Trim } from "@/components/create/types";

/** A handle: 24 px wide, outside the range it bounds (with a 48 px hit area). */
export const HANDLE_W = 24;

/**
 * Which limit a move ran into: the 1 s minimum. The clip's own ends stop a handle without one, and
 * there is no longest trim (no kind has a length limit since 1 Nov 2026).
 */
export type TrimLimit = "min" | null;

const near = (a: number, b: number) => Math.abs(a - b) < 0.001;

/** The time at `x` px along the frames (`inner` px wide, between the handles' outer edges). */
export function stripTime(x: number, inner: number, duration: number): number {
  if (inner <= 0 || duration <= 0) return 0;
  return Math.max(0, Math.min(duration, (x / inner) * duration));
}

/** Where time `t` sits along the frames, in px. */
export function stripX(t: number, inner: number, duration: number): number {
  if (duration <= 0) return 0;
  return Math.max(0, Math.min(inner, (t / duration) * inner));
}

/** Start being dragged to `t`: at least 1 s before the end, and not before the clip. */
export function dragStart(t: number, range: Trim): { value: number; limit: TrimLimit } {
  const hi = Math.max(0, range.end - TRIM_MIN_SECONDS);
  if (t > hi) return { value: hi, limit: "min" };
  return { value: Math.max(0, t), limit: null };
}

/** End being dragged to `t`: at least 1 s after the start, and within the clip. */
export function dragEnd(
  t: number,
  range: Trim,
  duration: number,
): { value: number; limit: TrimLimit } {
  const lo = Math.min(duration, range.start + TRIM_MIN_SECONDS);
  if (t < lo) return { value: lo, limit: "min" };
  return { value: Math.min(duration, t), limit: null };
}

/**
 * Start let go at `t` (5.7): it moves forward to the first keyframe at or after it, so a
 * copy-only cut never shows anything before the range. When that leaves less than 1 s, the last
 * keyframe that leaves 1 s is used instead (or the end moves out).
 */
export function releaseStart(
  t: number,
  range: Trim,
  keyframes: readonly number[],
  duration: number,
): Trim {
  let start = snapStart(t, keyframes);
  let end = range.end;
  if (end - start < TRIM_MIN_SECONDS - 0.0005) {
    const back = prevKeyframe(end - TRIM_MIN_SECONDS + 0.002, keyframes);
    if (back !== null) start = back;
    else end = Math.min(duration, start + TRIM_MIN_SECONDS);
  }
  return { start, end };
}

/** Start's keys: arrows step from cut to cut, Home and End to the first and last that fit. */
export function startKey(
  key: string,
  range: Trim,
  keyframes: readonly number[],
): { value: number; limit: TrimLimit } | null {
  const fits = (k: number) => range.end - k >= TRIM_MIN_SECONDS - 0.0005;
  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
    case "PageDown": {
      const k = prevKeyframe(range.start, keyframes);
      return k === null ? null : { value: k, limit: null };
    }
    case "ArrowRight":
    case "ArrowUp":
    case "PageUp": {
      const k = nextKeyframe(range.start, keyframes);
      if (k === null) return null;
      return fits(k) ? { value: k, limit: null } : { value: range.start, limit: "min" };
    }
    case "Home": {
      const k = keyframes.find(fits);
      return k === undefined ? null : { value: k, limit: null };
    }
    case "End": {
      const k = [...keyframes].reverse().find(fits);
      return k === undefined ? null : { value: k, limit: null };
    }
    default:
      return null;
  }
}

/** End's keys: 0.1 s with the arrows, 1 s with Page keys, the shortest and longest with Home/End. */
export function endKey(
  key: string,
  range: Trim,
  duration: number,
): { value: number; limit: TrimLimit } | null {
  const step =
    key === "ArrowRight" || key === "ArrowUp"
      ? END_STEP_SECONDS
      : key === "ArrowLeft" || key === "ArrowDown"
        ? -END_STEP_SECONDS
        : key === "PageUp"
          ? 1
          : key === "PageDown"
            ? -1
            : 0;
  if (key === "Home") return dragEnd(range.start + TRIM_MIN_SECONDS, range, duration);
  if (key === "End") return dragEnd(duration, range, duration);
  if (!step) return null;
  const moved = dragEnd(tenth(range.end + step), range, duration);
  return near(moved.value, range.end) && moved.limit === null ? null : moved;
}

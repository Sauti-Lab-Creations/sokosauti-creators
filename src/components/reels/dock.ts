// The Reels dock hides like Home's (owner, 1 Nov 2026: "the bottom navigation was not disappear as
// it should be when a user starts to scroll down just as in home feed"; reels-fix/SPEC.md 1.4, 3).
//
// Home's rule (AppShell, `/` only) with Home's thresholds: a scroll more than 1 s after the last
// touch, wheel or scrolling key is not the creator's own; moves under 8 px add up; within 80 px of
// the top the dock is shown; a scroll down hides it. Reels pages one reel per swipe, so two things
// are added, both so that nothing of the reel being watched is ever under the shown dock:
//
// - The rest: the reel the pager last came to rest on and the dock's state there. A slide behind
//   it, or the resting one while the dock is shown, is laid out above the dock; any other on the
//   whole screen (`slideArea`). Landing on a later reel hides the dock, on an earlier one or the
//   first shows it, on the same one restores it (`restAfter`). Every slide therefore arrives laid
//   out for the dock state it rests with, and a resting reel never moves when the dock does.
// - "Up shows" waits until the swipe can't turn back: a scroll back shows the dock once the finger
//   has lifted (or on a scrolling key), not while a drag back is still held (`liveDock`).
// - Once the finger has lifted, the glide is judged by where it is heading (`snapTarget`): a swipe
//   let go short snaps back to the reel at rest, gliding the other way, and the dock stays as that
//   reel had it instead of flashing out and back (or in and out).
//
// Home's own code stays in AppShell untouched (this job must not change Home); the shared values are
// pinned equal to Home's source by tests/reels/reelsDock.test.ts.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/** Moves smaller than this add up before they count (Home: `Math.abs(delta) < 8`). */
export const DOCK_STEP = 8;
/** Within this many px of the top the dock is shown (Home: `y < 80`). */
export const DOCK_TOP = 80;
/** A scroll this soon after a touch move, a wheel turn or a scrolling key is the creator's own (Home: `USER_SCROLL_MS`). */
export const DOCK_INPUT_MS = 1000;
/** The keys that scroll (Home: `SCROLL_KEYS`). */
export const DOCK_SCROLL_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);
/** Without `scrollend`, the pager is at rest after this long without a scroll event. */
export const DOCK_SETTLE_MS = 150;

/** The reel the pager last came to rest on, and whether the dock was shown there. */
export type ReelRest = { index: number; shown: boolean };

/** Where the page starts, on the server and the client: the first reel, the dock shown. */
export const REST_START: ReelRest = { index: 0, shown: true };

/**
 * The rest after the pager lands on `index`: the first reel shows the dock (Home: the top of the
 * page shows it); a later reel hides it; an earlier one shows it; the same one (a swipe that snapped
 * back) keeps what it had, and the same object comes back.
 */
export function restAfter(prev: ReelRest, index: number): ReelRest {
  if (index === 0) return prev.index === 0 && prev.shown ? prev : { index: 0, shown: true };
  if (index > prev.index) return { index, shown: false };
  if (index < prev.index) return { index, shown: true };
  return prev;
}

/** The area slide `i` is laid out in for this rest (frames.ts `ReelArea`). */
export function slideArea(i: number, rest: ReelRest): "above-dock" | "full-screen" {
  return i < rest.index || (i === rest.index && rest.shown) ? "above-dock" : "full-screen";
}

/**
 * The pager's index when it rests on a slide's top (within 1 px), else null (mid-swipe, or a drag
 * held between two reels). `height` is a slide's height (the pager's, fractional on a phone).
 */
export function landedIndex(scrollTop: number, height: number): number | null {
  if (!(height > 0)) return null;
  const index = Math.round(scrollTop / height);
  return Math.abs(scrollTop - index * height) <= 1 ? Math.max(0, index) : null;
}

/**
 * Home's rule for one counted scroll of the pager: shown (true), hidden (false) or no change (null).
 * `delta` is the move since the reference point, `y` the pager's scroll top, `sinceInputMs` the time
 * since the last touch move, wheel turn or scrolling key, `released` whether the swipe can no
 * longer turn back (the finger lifted, or a key).
 */
export function liveDock({
  delta,
  y,
  sinceInputMs,
  released,
}: {
  delta: number;
  y: number;
  sinceInputMs: number;
  released: boolean;
}): boolean | null {
  if (sinceInputMs > DOCK_INPUT_MS) return null;
  if (Math.abs(delta) < DOCK_STEP) return null;
  if (y < DOCK_TOP) return true;
  if (delta > 0) return false;
  return released ? true : null;
}

/**
 * Where a released glide is heading: the slide it will snap to, read from its direction (the
 * browser animates a released snap straight to its target). Moving back, the slide at or above `y`;
 * moving on, the slide at or below it; within 1 px of a slide's top, that slide.
 */
export function snapTarget(y: number, delta: number, height: number): number | null {
  if (!(height > 0) || delta === 0) return null;
  return Math.max(0, delta < 0 ? Math.floor((y + 1) / height) : Math.ceil((y - 1) / height));
}

/** What the page tells the tracker: the inputs Home listens to, and the lift. */
export type DockInput =
  | { kind: "touchstart" }
  | { kind: "touchmove" }
  | { kind: "touchend"; touchesLeft: number }
  | { kind: "wheel" }
  | { kind: "key"; key: string };

/**
 * The live rule's memory: the reference point, the last input and whether the swipe was released.
 * Pure (time and scroll positions come in), so tests/reels/reelsDock.test.ts drives it in node.
 */
export function dockTracker(startY = 0) {
  let reference = startY;
  let lastInput = -Infinity;
  let released = false;
  return {
    /** A touch, wheel or key on the page; `scrollTop` is the pager's at that moment. */
    input(e: DockInput, at: number, scrollTop: number): void {
      switch (e.kind) {
        case "touchstart":
          released = false;
          return;
        case "touchmove":
          lastInput = at;
          return;
        case "touchend":
          if (e.touchesLeft > 0) return;
          // Only what moves after the lift counts.
          released = true;
          reference = scrollTop;
          return;
        case "wheel":
          lastInput = at;
          released = false;
          return;
        case "key":
          if (!DOCK_SCROLL_KEYS.has(e.key)) return;
          lastInput = at;
          released = true;
      }
    },
    /**
     * A scroll of the pager to `y`: the dock's new state, or null for no change. `rest` (the reel
     * at rest and the dock's state there, with a slide's height): once the swipe is released, a
     * glide heading back to that same reel (a swipe that snaps back) keeps the dock as the reel
     * had it, whichever way the glide goes; only a glide to another reel follows Home's rule.
     */
    scroll(y: number, at: number, rest?: ReelRest & { height: number }): boolean | null {
      const sinceInputMs = at - lastInput;
      if (sinceInputMs > DOCK_INPUT_MS) {
        reference = y;
        return null;
      }
      const delta = y - reference;
      if (Math.abs(delta) < DOCK_STEP) return null;
      reference = y;
      if (released && rest && snapTarget(y, delta, rest.height) === rest.index) return rest.shown;
      return liveDock({ delta, y, sinceInputMs, released });
    },
    /** The pager came to rest at `y`. */
    land(y: number): void {
      reference = y;
    },
    get released(): boolean {
      return released;
    },
  };
}

/**
 * The rest when something other than a swipe shows the dock over the reel at rest (keyboard focus
 * moving into the dock): the same reel, now laid out above the dock, so nothing of it is ever under
 * the shown dock. The same object comes back when the dock is already shown there.
 */
export function restShown(prev: ReelRest): ReelRest {
  return prev.shown ? prev : { index: prev.index, shown: true };
}

/**
 * The Reels dock on the pager `pager`: `shown` (the dock now), `rest` (what the slides are laid out
 * for) and `show` (show it without a swipe: focus moved into it). `onHide` runs just before the
 * dock hides, so focus inside it can move first. `onKeyLanding` runs when a scrolling key brought
 * the pager to rest on another reel, so focus can follow the reel on screen. Off (`enabled` false,
 * the pre-REELS_LAYOUT rollback): always shown, never moves.
 */
export function useReelsDock(
  pager: RefObject<HTMLElement | null>,
  onHide: () => void,
  enabled = true,
  onKeyLanding?: (index: number) => void,
): { shown: boolean; rest: ReelRest; show: () => void } {
  const [shown, setShown] = useState(true);
  const [rest, setRest] = useState<ReelRest>(REST_START);
  const hideRef = useRef(onHide);
  hideRef.current = onHide;
  const keyLandingRef = useRef(onKeyLanding);
  keyLandingRef.current = onKeyLanding;
  // The live state and the rest, read by the listeners and by `show`.
  const live = useRef(true);
  const atRest = useRef<ReelRest>(REST_START);

  const show = useCallback(() => {
    if (!enabled) return;
    const next = restShown(atRest.current);
    if (next !== atRest.current) {
      atRest.current = next;
      setRest(next);
    }
    if (!live.current) {
      live.current = true;
      setShown(true);
    }
  }, [enabled]);

  useEffect(() => {
    const el = pager.current;
    if (!enabled || !el) return;
    const tracker = dockTracker(el.scrollTop);
    const set = (next: boolean) => {
      if (next === live.current) return;
      if (!next) hideRef.current();
      live.current = next;
      setShown(next);
    };
    // The last input, so a landing a scrolling key caused can move focus with it.
    let lastKey = -Infinity;
    let lastOther = -Infinity;
    // A slide is the pager's height, fractional on a phone: `clientHeight` would round it and
    // drift a pixel a reel.
    const height = () => el.getBoundingClientRect().height;
    const settle = () => {
      const y = el.scrollTop;
      const index = landedIndex(y, height());
      if (index === null) return;
      const prev = atRest.current;
      const next = restAfter(prev, index);
      if (next !== prev) {
        atRest.current = next;
        setRest(next);
      }
      set(next.shown);
      tracker.land(y);
      const at = performance.now();
      if (index !== prev.index && lastKey > lastOther && at - lastKey <= DOCK_INPUT_MS) {
        keyLandingRef.current?.(index);
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      const v = tracker.scroll(el.scrollTop, performance.now(), {
        ...atRest.current,
        height: height(),
      });
      if (v !== null) set(v);
      clearTimeout(timer);
      timer = setTimeout(settle, DOCK_SETTLE_MS);
    };
    const now = () => performance.now();
    const other = () => {
      lastOther = now();
    };
    const onTouchStart = () => {
      other();
      tracker.input({ kind: "touchstart" }, now(), el.scrollTop);
    };
    const onTouchMove = () => {
      other();
      tracker.input({ kind: "touchmove" }, now(), el.scrollTop);
    };
    const onTouchEnd = (e: TouchEvent) =>
      tracker.input({ kind: "touchend", touchesLeft: e.touches.length }, now(), el.scrollTop);
    const onWheel = () => {
      other();
      tracker.input({ kind: "wheel" }, now(), el.scrollTop);
    };
    const onKey = (e: KeyboardEvent) => {
      if (DOCK_SCROLL_KEYS.has(e.key)) lastKey = now();
      tracker.input({ kind: "key", key: e.key }, now(), el.scrollTop);
    };
    const passive = { passive: true } as const;
    el.addEventListener("scroll", onScroll, passive);
    el.addEventListener("scrollend", settle);
    window.addEventListener("touchstart", onTouchStart, passive);
    window.addEventListener("touchmove", onTouchMove, passive);
    window.addEventListener("touchend", onTouchEnd, passive);
    window.addEventListener("touchcancel", onTouchEnd, passive);
    window.addEventListener("wheel", onWheel, passive);
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("scrollend", settle);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [pager, enabled]);

  return { shown, rest, show };
}

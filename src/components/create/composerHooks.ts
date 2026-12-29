// Small hooks the composer's screens share: a layer that stays mounted while it animates out, the
// flow's one <video> element (spec 2.5, low-end hygiene rule 3), a value that settles after a
// pause, and the Material 3 motion values.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import type { Trim } from "./types";

/** Material 3 easing curves (the --ease-* tokens in styles.css), for the Web Animations API. */
export const EASE_STANDARD = "cubic-bezier(0.2, 0, 0, 1)";
export const EASE_DECEL = "cubic-bezier(0.05, 0.7, 0.1, 1)";
export const EASE_ACCEL = "cubic-bezier(0.3, 0, 0.8, 0.15)";

/**
 * The Material 3 state layer every pressable gets (spec 2.5): white at 8% while pressed, 100 ms in
 * and 200 ms out. The element must be positioned (relative, absolute or fixed).
 */
export const STATE_LAYER =
  "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:bg-white after:opacity-0 after:transition-opacity after:duration-200 active:after:opacity-[0.08] active:after:duration-100 motion-reduce:after:transition-none";

/** On the low tier every transition is a 120 ms opacity fade (spec 2.5). */
export const LOW_TIER_MS = 120;

/**
 * While a menu hangs over the stage, what it would half cover steps aside (create-v3 1.4 item 4):
 * the stage's other chips, and the notes and tools row under a wide photo. 120 ms, instant with
 * reduced motion.
 */
export const asideWhen = (hidden: boolean) =>
  cn(
    "transition-opacity duration-[120ms] motion-reduce:transition-none",
    hidden && "pointer-events-none opacity-0",
  );

/**
 * Keeps a layer mounted while it animates out. `shown` turns true one frame after mounting, so a
 * CSS transition runs from the closed look; after `open` turns false the layer stays `mounted` for
 * `exitMs`.
 */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; shown: boolean } {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setShown(false);
    const timer = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, exitMs]);
  return { mounted: open || mounted, shown: open && shown };
}

/** `value`, once it has stayed the same for `ms` (the caption's link check waits 300 ms). */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** Whether `ms` passed since `active` last turned true (the reading status line, at 800 ms). */
export function useAfter(active: boolean, ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    setDone(false);
    if (!active) return;
    const timer = setTimeout(() => setDone(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && done;
}

function makeVideo(): HTMLVideoElement {
  const v = document.createElement("video");
  v.muted = true;
  v.defaultMuted = true;
  v.playsInline = true;
  v.loop = true;
  v.preload = "auto";
  v.disablePictureInPicture = true;
  v.setAttribute("playsinline", "");
  v.setAttribute("disableremoteplayback", "");
  v.setAttribute("controlslist", "nodownload noplaybackrate noremoteplayback");
  v.className = "pointer-events-none block h-full w-full";
  v.addEventListener("contextmenu", (e) => e.preventDefault());
  return v;
}

/**
 * The flow's one <video>, playing `src` (a picked video's object URL). It is moved between the
 * stage, the cover picker and the full preview with `VideoSlot`, so a 2 GB phone never decodes the
 * same clip twice. Emptied and dropped when the composer unmounts.
 */
export function useFlowVideo(src: string | null): HTMLVideoElement | null {
  const [video] = useState(() => (typeof document === "undefined" ? null : makeVideo()));
  useEffect(() => {
    if (!video) return;
    if (src) {
      if (video.getAttribute("src") !== src) {
        video.src = src;
        video.load();
      }
      return;
    }
    if (video.hasAttribute("src")) {
      video.pause();
      video.removeAttribute("src");
      video.load();
    }
  }, [video, src]);
  useEffect(() => {
    if (!video) return;
    return () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    };
  }, [video]);
  return video;
}

/**
 * While `active`, the playing video stays inside `range` (create-v3 5.7): it starts at the range's
 * start and goes back there at its end, checked every presented frame (requestVideoFrameCallback,
 * else timeupdate), so the stage and the full preview loop what will post. A paused video (a cover
 * being captured, a frame being drawn) is left where it was put.
 */
export function useRangeLoop(video: HTMLVideoElement | null, active: boolean, range: Trim | null) {
  const start = range?.start ?? null;
  const end = range?.end ?? null;
  useEffect(() => {
    if (!video || !active || start === null || end === null) return;
    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (h: number) => void;
    };
    let handle = 0;
    let stopped = false;
    const check = () => {
      if (stopped) return;
      if (!video.paused && (video.currentTime >= end - 0.04 || video.currentTime < start - 0.25)) {
        video.currentTime = start;
      }
      if (v.requestVideoFrameCallback) handle = v.requestVideoFrameCallback(check);
    };
    if (video.currentTime < start - 0.01 || video.currentTime > end) video.currentTime = start;
    if (v.requestVideoFrameCallback) handle = v.requestVideoFrameCallback(check);
    else video.addEventListener("timeupdate", check);
    return () => {
      stopped = true;
      if (handle && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(handle);
      video.removeEventListener("timeupdate", check);
    };
  }, [video, active, start, end]);
}

/**
 * Resolves once `video` can show a frame (readyState 2), or after `ms` (the caller tries anyway).
 */
export function whenVideoReady(video: HTMLVideoElement, ms = 4000): Promise<void> {
  if (video.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", done);
      video.removeEventListener("error", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    video.addEventListener("loadeddata", done);
    video.addEventListener("error", done);
  });
}

/**
 * Moves `video` to `t` and resolves once the frame can be drawn: on `seeked`, then the next
 * presented frame (requestVideoFrameCallback) or 120 ms, whichever is first. Never rejects; gives
 * up after `ms`. Some Chrome builds present no frame for a paused video, so the frame callback is
 * never waited on alone.
 */
export function seekFrame(video: HTMLVideoElement, t: number, ms = 3000): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - t) < 0.001 && video.readyState >= 2) return resolve();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      video.removeEventListener("seeked", onSeeked);
      resolve();
    };
    const onSeeked = () => {
      const v = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      setTimeout(finish, 120);
      v.requestVideoFrameCallback?.(() => finish());
    };
    const cap = setTimeout(finish, ms);
    video.addEventListener("seeked", onSeeked);
    video.currentTime = t;
  });
}

/** A ref that always holds the latest value (for listeners registered once). */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Shakes an element (±4 px, 3 cycles, 240 ms), or on the low tier flashes a 2 px red outline. */
export function shake(el: Element | null, lowTier: boolean): void {
  if (!el || typeof (el as HTMLElement).animate !== "function") return;
  try {
    if (lowTier) {
      (el as HTMLElement).animate(
        [
          { outline: "2px solid var(--destructive)", outlineOffset: "2px" },
          { outline: "2px solid var(--destructive)", outlineOffset: "2px", offset: 0.99 },
          { outline: "2px solid transparent", outlineOffset: "2px" },
        ],
        { duration: 240 },
      );
      return;
    }
    const x = (px: number) => ({ transform: `translateX(${px}px)` });
    (el as HTMLElement).animate([x(0), x(-4), x(4), x(-4), x(4), x(-4), x(4), x(0)], {
      duration: 240,
      easing: "linear",
    });
  } catch {
    // No animation: the message and the error haptic still tell.
  }
}

/** Keeps Tab inside a dialog's own buttons and links; Escape calls `onEscape`. */
export function trapKeys(e: KeyboardEvent<HTMLElement>, onEscape: () => void) {
  if (e.key === "Escape") {
    e.preventDefault();
    onEscape();
    return;
  }
  if (e.key !== "Tab") return;
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"),
  );
  if (!items.length) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
  e.preventDefault();
  items[next]?.focus();
}

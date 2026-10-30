// Haptics for the create flow: four patterns, and nothing else buzzes. The rules keep them polite
// on budget Android phones: never before the person has touched the page, never while the page is
// hidden, and at most one buzz per 100 ms. Every call is wrapped, so a browser that throws (or has
// no vibration motor) never breaks a tap.
//
// No haptics fire for a picker cancel, typing, scrolling, progress updates or back.

export type Haptic = "tick" | "confirm" | "success" | "error";

/** navigator.vibrate patterns, in milliseconds. */
export const HAPTIC_PATTERNS: Readonly<Record<Haptic, number | readonly number[]>> = {
  // + tap, a tile, chip, switch or menu item, the hold threshold on +, carousel lift and drop,
  // cover selector release, the caption reaching its limit.
  tick: 8,
  // Post (the handoff).
  confirm: 15,
  // Live.
  success: [12, 60, 18],
  // A rejected file, Post blocked by a problem, a job that failed or paused.
  error: [20, 40, 20],
};

/** The shortest gap between two buzzes. */
export const HAPTIC_GAP_MS = 100;

/** What the haptics read from the browser; the real one comes from `globalThis`. */
export interface HapticsEnv {
  vibrate?: (pattern: number | number[]) => boolean;
  /** navigator.userActivation.hasBeenActive; undefined when the browser doesn't say. */
  hasBeenActive?: () => boolean | undefined;
  visibilityState?: () => string | undefined;
  now?: () => number;
}

/** A haptics function over `env`. Returns whether it buzzed. */
export function createHaptics(env: HapticsEnv): (name: Haptic) => boolean {
  const now = env.now ?? (() => Date.now());
  let last = -Infinity;
  return (name) => {
    try {
      if (!env.vibrate) return false;
      if (env.hasBeenActive?.() !== true) return false;
      if (env.visibilityState?.() !== "visible") return false;
      const t = now();
      if (t - last < HAPTIC_GAP_MS) return false;
      const pattern = HAPTIC_PATTERNS[name];
      const sent = env.vibrate(typeof pattern === "number" ? pattern : [...pattern]);
      if (sent) last = t;
      return sent;
    } catch {
      return false;
    }
  };
}

type NavigatorWithActivation = Navigator & { userActivation?: { hasBeenActive?: boolean } };

function browserEnv(): HapticsEnv {
  const nav = typeof navigator === "undefined" ? undefined : (navigator as NavigatorWithActivation);
  return {
    vibrate:
      nav && typeof nav.vibrate === "function" ? (pattern) => nav.vibrate(pattern) : undefined,
    hasBeenActive: () => nav?.userActivation?.hasBeenActive,
    visibilityState: () => (typeof document === "undefined" ? undefined : document.visibilityState),
  };
}

let browserHaptics: ((name: Haptic) => boolean) | null = null;

/** Buzzes `name` on this phone, if the rules allow it. Safe on the server and in any browser. */
export function haptic(name: Haptic): boolean {
  browserHaptics ??= createHaptics(browserEnv());
  return browserHaptics(name);
}

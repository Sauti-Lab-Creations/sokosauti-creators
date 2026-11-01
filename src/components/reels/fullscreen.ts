// Full screen for a wide reel (reels-rename 7.3): the slide's media box goes full screen, then the
// phone turns to landscape where it can. Each step is tried on its own: a browser without the
// Fullscreen API never shows the button, and one that refuses the orientation lock (a desktop, an
// unlocked rotation setting) still shows the reel full screen. Leaving full screen (the exit button,
// Back or the system gesture) unlocks the orientation.

type FullscreenDoc = Pick<Document, "fullscreenEnabled"> & {
  documentElement?: { requestFullscreen?: unknown } | null;
};

/** Whether this browser can put an element full screen (iPhone Safari can't: no button there). */
export function fullscreenSupported(doc: FullscreenDoc | undefined = globalThis.document): boolean {
  return (
    !!doc &&
    doc.fullscreenEnabled === true &&
    typeof doc.documentElement?.requestFullscreen === "function"
  );
}

/** Whether a reel gets the Full screen button: it is wide (r ≥ 1.2) and the browser can do it. */
export function offersFullscreen(wide: boolean, supported: boolean): boolean {
  return wide && supported;
}

type Orientation = { lock?: (o: string) => Promise<void>; unlock?: () => void };

function orientation(): Orientation | null {
  try {
    return (globalThis.screen?.orientation as unknown as Orientation | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Puts `el` full screen, then asks for landscape. False when full screen was refused. */
export async function enterFullscreen(el: HTMLElement): Promise<boolean> {
  try {
    await el.requestFullscreen({ navigationUI: "hide" });
  } catch {
    return false;
  }
  try {
    await orientation()?.lock?.("landscape");
  } catch {
    // No lock here (desktop, or the phone's rotation setting): the reel is still full screen.
  }
  return true;
}

/** Leaves full screen (the exit button); the change handler unlocks the orientation. */
export function exitFullscreen(): void {
  try {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  } catch {
    // Already out.
  }
}

type Focusable = { isConnected: boolean; focus: (o?: FocusOptions) => void };
type Slide = { querySelector: (selector: string) => unknown };

/** Marks a Full screen button (the stacked row's and the rail's), so focus can come back to it. */
export const FULLSCREEN_BUTTON = "data-reel-fullscreen";

/**
 * What had focus when full screen was asked for (the Full screen button, by a tap, a key or a screen
 * reader), so it gets focus back on the way out; null when nothing in particular had it.
 */
export function focusOpener(
  doc: Pick<Document, "activeElement" | "body"> | undefined = globalThis.document,
): Focusable | null {
  const at = doc?.activeElement as unknown as Focusable | null | undefined;
  return at && at !== (doc?.body as unknown) && typeof at.focus === "function" ? at : null;
}

/**
 * After full screen (WCAG 2.4.3): focus goes back to the button that opened it, or, when the slide
 * redrew it (a turn to landscape can switch the stacked row for the rail and back), to the slide's
 * own Full screen button, never to the top of the page. Returns what got focus.
 */
export function focusBack(opener: Focusable | null, slide: Slide | null): Focusable | null {
  const own = slide?.querySelector(`[${FULLSCREEN_BUTTON}]`) as Focusable | null | undefined;
  const target = opener?.isConnected ? opener : (own ?? null);
  target?.focus({ preventScroll: true });
  return target;
}

/** After leaving full screen by any path: let the phone turn freely again. */
export function unlockOrientation(): void {
  try {
    orientation()?.unlock?.();
  } catch {
    // Nothing was locked.
  }
}

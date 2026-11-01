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

/** After leaving full screen by any path: let the phone turn freely again. */
export function unlockOrientation(): void {
  try {
    orientation()?.unlock?.();
  } catch {
    // Nothing was locked.
  }
}

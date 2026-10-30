// The handoff flight (spec S12): after Post, the stage's first-slide thumbnail flies to the posting
// row's thumbnail on home, or to the floating pill's. The row and pill mark their thumbnail element
// with `data-upload-target="row"` / `"pill"`. FLIP, transform only, 400 ms on the standard curve;
// on the low tier a 200 ms fade instead.

export const UPLOAD_TARGET_ATTR = "data-upload-target";
export type UploadTarget = "row" | "pill";

export const FLIGHT_MS = 400;
export const FLIGHT_LOW_MS = 200;
export const FLIGHT_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/** How long to wait for the row or pill to mount after Post before giving up on the flight. */
export const TARGET_WAIT_MS = 160;

export type Rect = { left: number; top: number; width: number; height: number };

/** The transform that moves and scales a box at `from` onto `to` (origin top left). */
export function flipTransform(from: Rect, to: Rect): string {
  const sx = from.width > 0 ? to.width / from.width : 1;
  const sy = from.height > 0 ? to.height / from.height : 1;
  const dx = to.left - from.left;
  const dy = to.top - from.top;
  return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
}

/** Whether a box is on screen at all. */
export function onScreen(r: Rect, viewport: { width: number; height: number }): boolean {
  return (
    r.width > 0 &&
    r.height > 0 &&
    r.left < viewport.width &&
    r.top < viewport.height &&
    r.left + r.width > 0 &&
    r.top + r.height > 0
  );
}

/**
 * The visible thumbnail to fly to: the one `prefer` names when it is on screen, else whichever of
 * the row and the pill is. Null when neither is.
 */
export function findUploadTarget(prefer: UploadTarget = "row", root: ParentNode = document) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const order: UploadTarget[] = prefer === "row" ? ["row", "pill"] : ["pill", "row"];
  for (const name of order) {
    const els = root.querySelectorAll<HTMLElement>(`[${UPLOAD_TARGET_ATTR}="${name}"]`);
    for (const el of els) if (onScreen(el.getBoundingClientRect(), viewport)) return el;
  }
  return null;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Waits a few frames for the row or pill to mount (the job was enqueued this tick). */
async function waitForTarget(prefer: UploadTarget): Promise<HTMLElement | null> {
  const start = performance.now();
  for (;;) {
    const el = findUploadTarget(prefer);
    if (el || performance.now() - start > TARGET_WAIT_MS) return el;
    await nextFrame();
  }
}

function finished(anim: Animation): Promise<void> {
  return anim.finished.then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Flies a copy of `source` (the stage's first-slide thumbnail) to the posting row's or pill's
 * thumbnail, then removes the copy. Resolves when it is done, or at once when there is nothing to
 * fly to. Never throws: the handoff goes on without a flight.
 */
export async function flyToUploadTarget(
  source: HTMLElement | null,
  opts: { lowTier: boolean; prefer?: UploadTarget },
): Promise<void> {
  if (!source || typeof document === "undefined") return;
  try {
    const from = source.getBoundingClientRect();
    if (from.width <= 0 || from.height <= 0) return;
    const ghost = source.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("id");
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, {
      position: "fixed",
      left: `${from.left}px`,
      top: `${from.top}px`,
      width: `${from.width}px`,
      height: `${from.height}px`,
      margin: "0",
      zIndex: "80",
      pointerEvents: "none",
      transformOrigin: "0 0",
      willChange: opts.lowTier ? "opacity" : "transform",
    });
    document.body.appendChild(ghost);
    try {
      if (opts.lowTier) {
        await finished(
          ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: FLIGHT_LOW_MS,
            easing: "linear",
            fill: "forwards",
          }),
        );
        return;
      }
      const target = await waitForTarget(opts.prefer ?? "row");
      const to = target?.getBoundingClientRect();
      const frames: Keyframe[] = to
        ? [{ transform: "none" }, { transform: flipTransform(from, to) }]
        : [
            { transform: "none", opacity: 1 },
            { transform: "translateY(16px)", opacity: 0 },
          ];
      await finished(
        ghost.animate(frames, { duration: FLIGHT_MS, easing: FLIGHT_EASING, fill: "forwards" }),
      );
    } finally {
      ghost.remove();
    }
  } catch {
    // No flight: the post is already queued.
  }
}

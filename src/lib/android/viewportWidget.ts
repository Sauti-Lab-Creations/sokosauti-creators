// Keeping the composer's action bar above the Android keyboard.
//
// While the composer is mounted, the viewport meta gains `interactive-widget=resizes-content`, so
// Chrome shrinks the layout viewport when the keyboard opens and a bottom-fixed bar rides on top of
// it. The meta is put back on unmount. Whether Chrome applies a live change is day-1 check D6; the
// fallback is `--kb`, the keyboard's height read from visualViewport, which the action bar uses as
// its bottom offset. Where the meta change works, the layout viewport already ends at the keyboard
// and `--kb` stays 0, so the two never add up.

export type InteractiveWidget = "resizes-visual" | "resizes-content" | "overlays-content";

/** `content` (a viewport meta's) with interactive-widget set to `value`, every other key kept. */
export function withInteractiveWidget(
  content: string,
  value: InteractiveWidget = "resizes-content",
): string {
  const parts = content
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && p.split("=")[0]!.trim().toLowerCase() !== "interactive-widget");
  parts.push(`interactive-widget=${value}`);
  return parts.join(", ");
}

/** The element whose content is rewritten; the root's <meta name="viewport"> in the browser. */
export interface ViewportMeta {
  getAttribute(name: "content"): string | null;
  setAttribute(name: "content", value: string): void;
}

function viewportMeta(): ViewportMeta | null {
  if (typeof document === "undefined") return null;
  return document.querySelector('meta[name="viewport"]');
}

/**
 * Sets interactive-widget=resizes-content on the viewport meta and returns the function that puts
 * the old content back. Does nothing (and restores nothing) without a meta.
 */
export function resizeContentWithKeyboard(meta: ViewportMeta | null = viewportMeta()): () => void {
  if (!meta) return () => {};
  const before = meta.getAttribute("content");
  if (before === null) return () => {};
  try {
    meta.setAttribute("content", withInteractiveWidget(before));
  } catch {
    return () => {};
  }
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    try {
      meta.setAttribute("content", before);
    } catch {
      // The meta went with the page.
    }
  };
}

/** The part of the layout viewport the keyboard covers, in whole CSS px (never negative). */
export function keyboardInset(
  visual: { height: number; offsetTop: number },
  layoutHeight: number,
): number {
  return Math.max(0, Math.round(layoutHeight - visual.height - visual.offsetTop));
}

/** What trackKeyboardInset reads; `window` in the browser. */
export interface KeyboardWindow {
  innerHeight: number;
  visualViewport?: (EventTarget & { height: number; offsetTop: number }) | null;
}

/**
 * Writes the keyboard inset to `--kb` on `el` while the visual viewport changes, and returns the
 * function that stops and clears it. Without visualViewport, `--kb` stays unset (0px in CSS).
 */
export function trackKeyboardInset(
  win: KeyboardWindow,
  el: {
    style: { setProperty(name: string, value: string): void; removeProperty(name: string): void };
  },
): () => void {
  const vv = win.visualViewport;
  if (!vv) return () => {};
  const update = () => {
    el.style.setProperty("--kb", `${keyboardInset(vv, win.innerHeight)}px`);
  };
  update();
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  return () => {
    vv.removeEventListener("resize", update);
    vv.removeEventListener("scroll", update);
    el.style.removeProperty("--kb");
  };
}

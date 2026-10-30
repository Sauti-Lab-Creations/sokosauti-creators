// The Android status bar colour, as a stack. Each screen of the create flow pushes its colour when
// it shows and pops it when it goes; the bar shows the top of the stack, or the app's own colour
// when the stack is empty. React runs effect clean-ups child first, so pops can come in any order:
// each push returns its own pop, which removes that entry wherever it sits.
//
// A verified Trusted Web Activity takes the page's <meta name="theme-color"> (day-1 check D4).
// Where a live change is ignored nothing breaks: every screen is designed to sit under #0B0907.

/** Status bar colours, from the create flow spec (section 2.5). */
export const THEME_COLORS = {
  /** The app, the feed and the composer: the page background (twa-manifest themeColor). */
  app: "#0B0907",
  /** The launcher: its 60% scrim over the background. */
  launcher: "#040403",
  /** The composer's discard sheet, mixed dialog and first-post acknowledgement: the same scrim. */
  scrim: "#040403",
  /** The upload tray and the first-post sheet: CollabSheet's 70% overlay over the background. */
  sheet: "#030302",
  /** The composer scrolled past its stage: the app bar's #14110E surface. */
  appBar: "#14110E",
  /** Adjust, Cover and Full preview. */
  media: "#000000",
} as const;

/** The element the colour is written to; the root's <meta name="theme-color"> in the browser. */
export interface ThemeColorTarget {
  setAttribute(name: "content", value: string): void;
}

export interface ThemeColorStack {
  /** Shows `hex` until the returned function runs. Running it twice does nothing. */
  push(hex: string): () => void;
  /** Takes the newest colour off (when its own pop isn't at hand). */
  pop(): void;
  /** The colour shown now. */
  current(): string;
  /** Empties the stack, so the app colour shows again (closing the flow). */
  reset(): void;
}

export function createThemeColorStack(
  target: () => ThemeColorTarget | null,
  base: string = THEME_COLORS.app,
): ThemeColorStack {
  const stack: Array<{ hex: string }> = [];
  const current = () => stack[stack.length - 1]?.hex ?? base;
  const apply = () => {
    try {
      target()?.setAttribute("content", current());
    } catch {
      // A missing or detached meta only loses the colour, never the screen.
    }
  };
  return {
    push(hex) {
      const entry = { hex };
      stack.push(entry);
      apply();
      return () => {
        const i = stack.indexOf(entry);
        if (i < 0) return;
        stack.splice(i, 1);
        apply();
      };
    },
    pop() {
      if (stack.pop()) apply();
    },
    current,
    reset() {
      stack.length = 0;
      apply();
    },
  };
}

function themeMeta(): ThemeColorTarget | null {
  if (typeof document === "undefined") return null;
  return document.querySelector('meta[name="theme-color"]');
}

let pageStack: ThemeColorStack | null = null;

/** The page's stack, writing to the root's <meta name="theme-color"> (src/routes/__root.tsx). */
export function themeColor(): ThemeColorStack {
  pageStack ??= createThemeColorStack(themeMeta);
  return pageStack;
}

/**
 * Shows `hex` in the status bar until the returned function runs:
 * `useEffect(() => pushThemeColor(hex), [hex])`.
 */
export function pushThemeColor(hex: string): () => void {
  return themeColor().push(hex);
}

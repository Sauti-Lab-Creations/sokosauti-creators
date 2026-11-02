// The Reels dock hides like Home's (owner, 1 Nov 2026: "the bottom navigation was not disappear as
// it should be when a user starts to scroll down just as in home feed"; reels-fix/SPEC.md 1.4, 3).
// The rule is pure (src/components/reels/dock.ts) and driven here in node: where each slide is laid
// out (`slideArea`), what a landing does (`restAfter`), Home's thresholds on the live scroll
// (`liveDock`, `dockTracker`), and that Home's own rule in AppShell is untouched. Chromium runs of
// every swipe are in reels-fix/after (S1 to S5).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DOCK_INPUT_MS,
  DOCK_SCROLL_KEYS,
  DOCK_STEP,
  DOCK_TOP,
  REST_START,
  dockTracker,
  landedIndex,
  liveDock,
  restAfter,
  slideArea,
  type ReelRest,
} from "../../src/components/reels/dock";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("restAfter: what landing on a reel does to the dock", () => {
  it("shows it on the first reel, from any state (Home: the top of the page shows it)", () => {
    for (const prev of [
      { index: 0, shown: false },
      { index: 3, shown: false },
      { index: 3, shown: true },
    ]) {
      expect(restAfter(prev, 0)).toEqual({ index: 0, shown: true });
    }
    expect(restAfter(REST_START, 0)).toBe(REST_START);
  });

  it("hides it on a later reel and shows it on an earlier one, however far the jump", () => {
    expect(restAfter({ index: 0, shown: true }, 1)).toEqual({ index: 1, shown: false });
    expect(restAfter({ index: 2, shown: true }, 3)).toEqual({ index: 3, shown: false });
    expect(restAfter({ index: 4, shown: false }, 3)).toEqual({ index: 3, shown: true });
    // End and Home, or a tab switch that clamps to a shorter list.
    expect(restAfter({ index: 1, shown: false }, 7)).toEqual({ index: 7, shown: false });
    expect(restAfter({ index: 7, shown: false }, 2)).toEqual({ index: 2, shown: true });
  });

  it("keeps what the reel had when a swipe snaps back to it", () => {
    const hidden = { index: 4, shown: false };
    const shown = { index: 4, shown: true };
    expect(restAfter(hidden, 4)).toBe(hidden);
    expect(restAfter(shown, 4)).toBe(shown);
  });
});

describe("slideArea: where each slide is laid out", () => {
  it("puts a slide behind the rest above the dock, one ahead on the whole screen", () => {
    const rest = { index: 3, shown: false };
    expect([0, 1, 2].map((i) => slideArea(i, rest))).toEqual([
      "above-dock",
      "above-dock",
      "above-dock",
    ]);
    expect([4, 5].map((i) => slideArea(i, rest))).toEqual(["full-screen", "full-screen"]);
  });

  it("lays out the resting slide by the dock's state there", () => {
    expect(slideArea(3, { index: 3, shown: true })).toBe("above-dock");
    expect(slideArea(3, { index: 3, shown: false })).toBe("full-screen");
    // The server's render: the first reel above the shown dock, every other on the whole screen.
    expect(slideArea(0, REST_START)).toBe("above-dock");
    expect(slideArea(1, REST_START)).toBe("full-screen");
  });

  it("never re-lays out a landed slide, and never rests a full-screen slide under the shown dock", () => {
    // A random walk of 500 landings (one reel on or back, a jump, the same reel, the first).
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    let rest: ReelRest = REST_START;
    for (let n = 0; n < 500; n++) {
      const pick = rand();
      const index =
        pick < 0.4
          ? rest.index + 1
          : pick < 0.7
            ? Math.max(0, rest.index - 1)
            : pick < 0.8
              ? rest.index
              : pick < 0.9
                ? Math.floor(rand() * 12)
                : 0;
      const before = slideArea(index, rest);
      const next = restAfter(rest, index);
      // The slide the pager lands on keeps the box it arrived in: nothing moves at the landing.
      expect(slideArea(index, next), `landing ${n}: ${rest.index} → ${index}`).toBe(before);
      // A resting reel on the whole screen always has the dock hidden (R3).
      if (slideArea(next.index, next) === "full-screen") expect(next.shown).toBe(false);
      else expect(next.shown).toBe(true);
      rest = next;
    }
  });
});

describe("landedIndex: the pager at rest on a slide", () => {
  it("is the slide whose top is within 1 px of the scroll position, else none", () => {
    expect(landedIndex(0, 740)).toBe(0);
    expect(landedIndex(1480, 740)).toBe(2);
    expect(landedIndex(1480.8, 740)).toBe(2);
    expect(landedIndex(1478.9, 740)).toBeNull();
    expect(landedIndex(300, 740)).toBeNull();
    // A phone's fractional slide height (731.43 px at 2.625x): no drift ten reels down.
    expect(landedIndex(7314.3, 731.43)).toBe(10);
    expect(landedIndex(0, 0)).toBeNull();
  });
});

describe("liveDock: Home's thresholds on the pager's scroll", () => {
  const at = (delta: number, y: number, released = false, sinceInputMs = 10) =>
    liveDock({ delta, y, sinceInputMs, released });

  it("uses Home's numbers", () => {
    expect([DOCK_STEP, DOCK_TOP, DOCK_INPUT_MS]).toEqual([8, 80, 1000]);
    expect([...DOCK_SCROLL_KEYS]).toEqual([
      "ArrowUp",
      "ArrowDown",
      "PageUp",
      "PageDown",
      "Home",
      "End",
      " ",
    ]);
  });

  it("ignores a move under 8 px, hides on 8 px forward, and keeps it shown in the top 80 px", () => {
    expect(at(7, 200)).toBeNull();
    expect(at(-7, 200, true)).toBeNull();
    expect(at(8, 80)).toBe(false);
    expect(at(8, 79)).toBe(true);
  });

  it("shows it on a scroll back only once the swipe is released", () => {
    expect(at(-8, 80, false)).toBeNull();
    expect(at(-8, 80, true)).toBe(true);
  });

  it("leaves a scroll more than 1 s after the last input alone (not the creator's own)", () => {
    expect(at(40, 400, false, 1001)).toBeNull();
    expect(at(-40, 400, true, 1001)).toBeNull();
    expect(at(40, 400, false, 1000)).toBe(false);
  });
});

describe("dockTracker: the reference point, the input gate and the release", () => {
  it("adds small moves up from the reference point", () => {
    const d = dockTracker(740);
    d.input({ kind: "touchstart" }, 0, 740);
    d.input({ kind: "touchmove" }, 10, 740);
    expect(d.scroll(745, 20)).toBeNull();
    expect(d.scroll(747, 30)).toBeNull();
    // 745, 747, then 748: 8 px from 740 once added up.
    expect(d.scroll(748, 40)).toBe(false);
  });

  it("moves only the reference point for a scroll long after any input", () => {
    const d = dockTracker(0);
    d.input({ kind: "touchmove" }, 0, 0);
    expect(d.scroll(500, 1500)).toBeNull();
    d.input({ kind: "touchmove" }, 1600, 500);
    // Counted from 500, not from 0.
    expect(d.scroll(505, 1610)).toBeNull();
    expect(d.scroll(510, 1620)).toBe(false);
  });

  it("holds a drag back until the finger lifts, then shows the dock on the glide back", () => {
    const d = dockTracker(1480);
    d.input({ kind: "touchstart" }, 0, 1480);
    d.input({ kind: "touchmove" }, 10, 1480);
    expect(d.released).toBe(false);
    expect(d.scroll(1400, 20)).toBeNull();
    // A second finger lifting is not a release.
    d.input({ kind: "touchend", touchesLeft: 1 }, 25, 1400);
    expect(d.released).toBe(false);
    // The lift: released, and only what moves after it counts.
    d.input({ kind: "touchend", touchesLeft: 0 }, 30, 1395);
    expect(d.released).toBe(true);
    expect(d.scroll(1390, 40)).toBeNull();
    expect(d.scroll(1387, 50)).toBe(true);
  });

  it("clears the release on a new touch or a wheel turn, and sets it on a scrolling key", () => {
    const d = dockTracker(1480);
    d.input({ kind: "touchend", touchesLeft: 0 }, 0, 1480);
    expect(d.released).toBe(true);
    d.input({ kind: "touchstart" }, 5, 1480);
    expect(d.released).toBe(false);
    d.input({ kind: "key", key: "PageUp" }, 10, 1480);
    expect(d.released).toBe(true);
    expect(d.scroll(1400, 20)).toBe(true);
    d.input({ kind: "wheel" }, 30, 1400);
    expect(d.released).toBe(false);
    expect(d.scroll(1300, 40)).toBeNull();
    // A key that doesn't scroll neither opens the gate nor releases.
    const k = dockTracker(1480);
    k.input({ kind: "key", key: "a" }, 0, 1480);
    expect(k.released).toBe(false);
    expect(k.scroll(1300, 10)).toBeNull();
  });

  it("starts counting from where the pager came to rest", () => {
    const d = dockTracker(0);
    d.input({ kind: "touchmove" }, 0, 0);
    d.land(740);
    expect(d.scroll(745, 10)).toBeNull();
    expect(d.scroll(748, 20)).toBe(false);
  });
});

describe("Home's dock is unchanged (this job must not touch Home)", () => {
  const shell = read("src/components/AppShell.tsx");
  const home = shell.slice(0, shell.indexOf("export function BottomNav"));

  it("keeps Home's rule and thresholds in AppShell, the values the Reels rule copies", () => {
    expect(shell).toContain("const USER_SCROLL_MS = 1000;");
    expect(shell).toContain(
      'const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);',
    );
    expect(home).toContain("if (Math.abs(delta) < 8) return;");
    expect(home).toContain("setDockVisible(delta < 0 || y < 80);");
  });

  it("keeps Home's nav sliding 300 ms with no reduced-motion guard", () => {
    const nav = home.slice(home.indexOf("{/* Bottom dock"));
    expect(nav).toContain(
      'className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] transition-transform duration-300"',
    );
    expect(nav).toContain('translateY(${dockVisible ? "0px" : "calc(100% + 7rem)"})');
    expect(nav.slice(0, nav.indexOf("</nav>"))).not.toContain("motion-reduce");
  });
});

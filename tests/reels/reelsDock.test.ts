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
  restShown,
  slideArea,
  snapTarget,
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

describe("restShown: the dock shown over the reel at rest without a swipe (keyboard focus)", () => {
  it("lays the resting reel out above the dock, and changes nothing when it already is", () => {
    const hidden = { index: 5, shown: false };
    expect(restShown(hidden)).toEqual({ index: 5, shown: true });
    expect(slideArea(5, restShown(hidden))).toBe("above-dock");
    // Only the resting slide changes area; every other slide stays where it was.
    for (const i of [3, 4, 6, 7])
      expect(slideArea(i, restShown(hidden))).toBe(slideArea(i, hidden));
    const shown = { index: 5, shown: true };
    expect(restShown(shown)).toBe(shown);
    // The next landing goes on from there as usual.
    expect(restAfter(restShown(hidden), 6)).toEqual({ index: 6, shown: false });
    expect(restAfter(restShown(hidden), 5)).toEqual({ index: 5, shown: true });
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

describe("snapTarget: where a released glide is heading", () => {
  it("is the slide at or above the scroll moving back, at or below it moving on", () => {
    expect(snapTarget(1300, -8, 740)).toBe(1);
    expect(snapTarget(1300, 8, 740)).toBe(2);
    expect(snapTarget(1600, -8, 740)).toBe(2);
    expect(snapTarget(800, 8, 740)).toBe(2);
    // Within 1 px of a slide's top it is that slide, either way, also on a fractional height.
    expect(snapTarget(1480.6, 8, 740)).toBe(2);
    expect(snapTarget(1479.4, -8, 740)).toBe(2);
    expect(snapTarget(1829, -8, 914.67)).toBe(2);
    expect(snapTarget(4, -8, 740)).toBe(0);
    expect(snapTarget(400, 0, 740)).toBeNull();
    expect(snapTarget(400, 8, 0)).toBeNull();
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

  it("keeps the dock hidden when a swipe on is let go short and snaps back to a hidden rest", () => {
    // Reel 2 at rest with the dock hidden (reached by swiping on); a 20 % drag on, let go.
    const rest = { index: 2, shown: false, height: 740 };
    const d = dockTracker(1480);
    d.input({ kind: "touchstart" }, 0, 1480);
    d.input({ kind: "touchmove" }, 10, 1480);
    expect(d.scroll(1530, 20, rest)).toBe(false);
    expect(d.scroll(1628, 60, rest)).toBe(false);
    d.input({ kind: "touchend", touchesLeft: 0 }, 300, 1628);
    // The glide back to reel 2: Home's "up shows" would show it here; it stays hidden.
    for (const [y, t] of [
      [1600, 320],
      [1550, 340],
      [1500, 360],
      [1481, 380],
    ]) {
      expect(d.scroll(y, t, rest), `y ${y}`).toBe(false);
    }
  });

  it("keeps the dock shown when a swipe back is let go short and snaps back to a shown rest", () => {
    // Reel 1 at rest with the dock shown (reached by swiping back); a 20 % drag back, let go.
    const rest = { index: 1, shown: true, height: 740 };
    const d = dockTracker(740);
    d.input({ kind: "touchstart" }, 0, 740);
    d.input({ kind: "touchmove" }, 10, 740);
    // Held, it waits (Home's "up shows" only once released).
    expect(d.scroll(680, 20, rest)).toBeNull();
    expect(d.scroll(607, 60, rest)).toBeNull();
    d.input({ kind: "touchend", touchesLeft: 0 }, 300, 607);
    // The glide on, back to reel 1: Home's "down hides" would hide it here; it stays shown.
    for (const [y, t] of [
      [640, 320],
      [700, 340],
      [739, 360],
    ]) {
      expect(d.scroll(y, t, rest), `y ${y}`).toBe(true);
    }
  });

  it("still follows Home's rule for a released glide to another reel", () => {
    // A swipe back committed from a hidden rest at reel 2: shown as soon as it glides back.
    const back = dockTracker(1480);
    back.input({ kind: "touchmove" }, 0, 1480);
    back.input({ kind: "touchend", touchesLeft: 0 }, 10, 1470);
    expect(back.scroll(1460, 20, { index: 2, shown: false, height: 740 })).toBe(true);
    // A swipe on committed from a shown rest at reel 1: hidden as it glides on.
    const on = dockTracker(740);
    on.input({ kind: "touchmove" }, 0, 740);
    on.input({ kind: "touchend", touchesLeft: 0 }, 10, 760);
    expect(on.scroll(770, 20, { index: 1, shown: true, height: 740 })).toBe(false);
    // PageUp and End from a reel's button: a key releases, and the glide goes to another reel.
    const up = dockTracker(2220);
    up.input({ kind: "key", key: "PageUp" }, 0, 2220);
    expect(up.scroll(2200, 10, { index: 3, shown: false, height: 740 })).toBe(true);
    const end = dockTracker(2220);
    end.input({ kind: "key", key: "End" }, 0, 2220);
    expect(end.scroll(2235, 10, { index: 3, shown: true, height: 740 })).toBe(false);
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

  it("keeps Home's nav sliding the distance and time the Reels dock copies", () => {
    // Only what Reels mirrors (BottomNav's slide), so a change on Home has to be made on Reels too;
    // nothing here forbids Home anything else (a reduced-motion guard, a class order).
    const nav = home.slice(home.indexOf("{/* Bottom dock"));
    const tag = nav.slice(0, nav.indexOf(">", nav.indexOf("className=")));
    expect(tag).toContain('translateY(${dockVisible ? "0px" : "calc(100% + 7rem)"})');
    expect(tag).toMatch(/\btransition-transform\b/);
    expect(tag).toMatch(/\bduration-300\b/);
  });
});

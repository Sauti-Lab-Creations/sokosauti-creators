// The create flow's haptics (src/lib/android/haptics.ts): exactly four patterns, and the rules that
// keep them polite on budget phones (never before a touch, never while hidden, at most one buzz per
// 100 ms, never throwing). Run against a fake navigator.
import { describe, expect, it } from "vitest";
import {
  HAPTIC_GAP_MS,
  HAPTIC_PATTERNS,
  createHaptics,
  haptic,
  type HapticsEnv,
} from "../../src/lib/android/haptics";

function hapticsFake(over: Partial<HapticsEnv> = {}) {
  const sent: Array<number | number[]> = [];
  let t = 1_000;
  const env: HapticsEnv = {
    vibrate: (p) => {
      sent.push(p);
      return true;
    },
    hasBeenActive: () => true,
    visibilityState: () => "visible",
    now: () => t,
    ...over,
  };
  return {
    buzz: createHaptics(env),
    sent,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("haptics", () => {
  it("has exactly four patterns", () => {
    expect(HAPTIC_PATTERNS).toEqual({
      tick: 8,
      confirm: 15,
      success: [12, 60, 18],
      error: [20, 40, 20],
    });
  });

  it("sends each pattern to navigator.vibrate", () => {
    const h = hapticsFake();
    for (const name of ["tick", "confirm", "success", "error"] as const) {
      expect(h.buzz(name)).toBe(true);
      h.advance(HAPTIC_GAP_MS);
    }
    expect(h.sent).toEqual([8, 15, [12, 60, 18], [20, 40, 20]]);
  });

  it("never buzzes before the person has touched the page", () => {
    expect(hapticsFake({ hasBeenActive: () => false }).buzz("tick")).toBe(false);
    expect(hapticsFake({ hasBeenActive: () => undefined }).buzz("tick")).toBe(false);
  });

  it("never buzzes while the page is hidden", () => {
    const h = hapticsFake({ visibilityState: () => "hidden" });
    expect(h.buzz("success")).toBe(false);
    expect(h.sent).toEqual([]);
  });

  it("buzzes at most once per 100 ms", () => {
    const h = hapticsFake();
    expect(h.buzz("tick")).toBe(true);
    h.advance(HAPTIC_GAP_MS - 1);
    expect(h.buzz("tick")).toBe(false);
    h.advance(1);
    expect(h.buzz("error")).toBe(true);
    expect(h.sent).toEqual([8, [20, 40, 20]]);
  });

  it("a refused buzz does not start the gap", () => {
    let accept = false;
    const h = hapticsFake({ vibrate: () => accept });
    expect(h.buzz("tick")).toBe(false);
    accept = true;
    expect(h.buzz("tick")).toBe(true);
  });

  it("never throws, with no motor or a browser that throws", () => {
    expect(hapticsFake({ vibrate: undefined }).buzz("tick")).toBe(false);
    const throwing = hapticsFake({
      vibrate: () => {
        throw new Error("blocked");
      },
    });
    expect(throwing.buzz("tick")).toBe(false);
    // The page helper on the server: no navigator.vibrate, no document.
    expect(haptic("confirm")).toBe(false);
  });
});

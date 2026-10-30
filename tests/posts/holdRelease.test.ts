// A long press on a profile tile opens Post options under the finger (create-v3 3.1): the release
// that follows is dropped wherever it lands, and nothing after it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RELEASE_CLICK_MS, swallowRelease } from "../../src/components/posts/holdRelease";

const pointer = (type: string, pointerId: number) =>
  Object.assign(new Event(type, { cancelable: true }), { pointerId });
const click = () => new Event("click", { cancelable: true });

let win: EventTarget;
beforeEach(() => {
  vi.useFakeTimers();
  win = new EventTarget();
});
afterEach(() => vi.useRealTimers());

describe("the release after a long press", () => {
  it("drops the click the release makes, and lets the next tap through", () => {
    swallowRelease(win, 7);
    win.dispatchEvent(pointer("pointerup", 7));
    const release = click();
    win.dispatchEvent(release);
    expect(release.defaultPrevented).toBe(true);
    // The next tap on the tile opens the post.
    win.dispatchEvent(pointer("pointerdown", 8));
    const tap = click();
    win.dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(false);
  });

  it("cancels a touch release, so no click or mouse events land on the sheet's row", () => {
    swallowRelease(win, 3);
    const end = new Event("touchend", { cancelable: true });
    win.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
  });

  it("ends soon after the finger lifts when no click comes (Android's own long press drops it)", () => {
    swallowRelease(win, 1);
    win.dispatchEvent(pointer("pointerup", 1));
    vi.advanceTimersByTime(RELEASE_CLICK_MS + 1);
    // Enter on the tile, or TalkBack's double-tap, starts with no press.
    const key = click();
    win.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
  });

  it("waits for the holding pointer's release, not another's", () => {
    swallowRelease(win, 1);
    win.dispatchEvent(pointer("pointerup", 2));
    vi.advanceTimersByTime(RELEASE_CLICK_MS + 1);
    const release = click();
    win.dispatchEvent(release);
    expect(release.defaultPrevented).toBe(true);
  });

  it("ends when the caller says so", () => {
    const done = swallowRelease(win, 1);
    done();
    const tap = click();
    win.dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(false);
  });
});

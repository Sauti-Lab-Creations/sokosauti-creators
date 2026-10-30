// The snackbar store (src/components/create/snackStore.ts, spec S17): one at a time, a new one
// replaces the old, 4 s on screen or 6 s with an action, and an action runs once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SNACK_ACTION_MS,
  SNACK_MS,
  dismissSnack,
  getSnack,
  runSnackAction,
  showSnack,
  subscribeSnack,
} from "../../src/components/create/snackStore";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  dismissSnack();
  vi.useRealTimers();
});

describe("the snackbar", () => {
  it("shows for 4 s", () => {
    showSnack("Photo removed");
    expect(getSnack()).toMatchObject({ text: "Photo removed", action: null });
    vi.advanceTimersByTime(SNACK_MS - 1);
    expect(getSnack()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(getSnack()).toBeNull();
  });

  it("shows for 6 s with an action", () => {
    showSnack("Photo removed", { label: "Undo", run: () => {} });
    vi.advanceTimersByTime(SNACK_MS);
    expect(getSnack()).not.toBeNull();
    vi.advanceTimersByTime(SNACK_ACTION_MS - SNACK_MS);
    expect(getSnack()).toBeNull();
  });

  it("a new one replaces the old, with a fresh timer", () => {
    const first = showSnack("One");
    vi.advanceTimersByTime(SNACK_MS - 100);
    const second = showSnack("Two");
    expect(second).not.toBe(first);
    vi.advanceTimersByTime(200);
    expect(getSnack()).toMatchObject({ id: second, text: "Two" });
  });

  it("dismissing an old id leaves the new one", () => {
    const first = showSnack("One");
    showSnack("Two");
    dismissSnack(first);
    expect(getSnack()?.text).toBe("Two");
    dismissSnack();
    expect(getSnack()).toBeNull();
  });

  it("an action runs once and hides the snackbar", () => {
    const run = vi.fn();
    const id = showSnack("Photo removed", { label: "Undo", run });
    runSnackAction(id);
    runSnackAction(id);
    expect(run).toHaveBeenCalledTimes(1);
    expect(getSnack()).toBeNull();
  });

  it("tells listeners about every change", () => {
    const listener = vi.fn();
    const off = subscribeSnack(listener);
    showSnack("One");
    vi.advanceTimersByTime(SNACK_MS);
    off();
    showSnack("Two");
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

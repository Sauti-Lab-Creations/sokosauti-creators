// Keeping the composer's action bar above the Android keyboard (src/lib/android/viewportWidget.ts):
// the viewport meta gains interactive-widget=resizes-content while the composer is open, and --kb
// follows the visual viewport where that meta change is ignored (day-1 check D6).
import { describe, expect, it } from "vitest";
import {
  keyboardInset,
  resizeContentWithKeyboard,
  trackKeyboardInset,
  withInteractiveWidget,
} from "../../src/lib/android/viewportWidget";

describe("viewport and keyboard", () => {
  const ROOT = "width=device-width, initial-scale=1, viewport-fit=cover";

  it("adds interactive-widget and keeps every other key", () => {
    expect(withInteractiveWidget(ROOT)).toBe(`${ROOT}, interactive-widget=resizes-content`);
  });

  it("replaces an interactive-widget already there instead of adding a second", () => {
    expect(withInteractiveWidget(`${ROOT}, interactive-widget=overlays-content`)).toBe(
      `${ROOT}, interactive-widget=resizes-content`,
    );
    expect(withInteractiveWidget("width=device-width,Interactive-Widget = resizes-visual")).toBe(
      "width=device-width, interactive-widget=resizes-content",
    );
  });

  it("puts the meta back when the composer unmounts, once", () => {
    let content: string | null = ROOT;
    const meta = {
      getAttribute: () => content,
      setAttribute: (_: "content", v: string) => {
        content = v;
      },
    };
    const restore = resizeContentWithKeyboard(meta);
    expect(content).toBe(`${ROOT}, interactive-widget=resizes-content`);
    restore();
    expect(content).toBe(ROOT);
    content = "changed by someone else";
    restore();
    expect(content).toBe("changed by someone else");
  });

  it("does nothing without a meta (the server)", () => {
    expect(() => resizeContentWithKeyboard()()).not.toThrow();
  });

  it("measures the keyboard from the visual viewport, never below 0", () => {
    expect(keyboardInset({ height: 500, offsetTop: 0 }, 844)).toBe(344);
    expect(keyboardInset({ height: 500, offsetTop: 20 }, 844)).toBe(324);
    expect(keyboardInset({ height: 844, offsetTop: 0 }, 844)).toBe(0);
    // resizes-content worked: the layout viewport already ends at the keyboard.
    expect(keyboardInset({ height: 500, offsetTop: 0 }, 500)).toBe(0);
    expect(keyboardInset({ height: 900, offsetTop: 0 }, 844)).toBe(0);
  });

  it("writes --kb while the visual viewport moves, and clears it when stopped", () => {
    const vv = Object.assign(new EventTarget(), { height: 844, offsetTop: 0 });
    const props = new Map<string, string>();
    const el = {
      style: {
        setProperty: (k: string, v: string) => void props.set(k, v),
        removeProperty: (k: string) => void props.delete(k),
      },
    };
    const stop = trackKeyboardInset({ innerHeight: 844, visualViewport: vv }, el);
    expect(props.get("--kb")).toBe("0px");
    vv.height = 520;
    vv.dispatchEvent(new Event("resize"));
    expect(props.get("--kb")).toBe("324px");
    stop();
    expect(props.has("--kb")).toBe(false);
    vv.height = 400;
    vv.dispatchEvent(new Event("resize"));
    expect(props.has("--kb")).toBe(false);
  });

  it("leaves --kb unset without visualViewport", () => {
    const props = new Map<string, string>();
    const el = {
      style: {
        setProperty: (k: string, v: string) => void props.set(k, v),
        removeProperty: (k: string) => void props.delete(k),
      },
    };
    trackKeyboardInset({ innerHeight: 844 }, el)();
    expect(props.size).toBe(0);
  });
});

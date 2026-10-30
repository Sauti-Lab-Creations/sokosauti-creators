// Where a menu goes (create-v3 1.4 item 4): 16 px inside the screen, under its anchor, or over it
// near the bottom, and never taller than the room it has.
import { describe, expect, it } from "vitest";
import { menuPlacement } from "../../src/components/create/menuPlacement";

const anchor = (left: number, top: number, h = 36) => ({ left, top, bottom: top + h, width: 80 });

describe("menuPlacement", () => {
  it("hangs under the anchor, kept 16 px inside the screen", () => {
    expect(menuPlacement(anchor(28, 76), 240, 200, 390, 844)).toEqual({
      left: 28,
      top: 116,
      maxHeight: 844 - 116 - 16,
      above: false,
    });
    expect(menuPlacement(anchor(4, 76), 240, 200, 390, 844).left).toBe(16);
    // An anchor near the right edge: the menu ends 16 px from it.
    expect(menuPlacement(anchor(300, 76), 240, 200, 360, 740).left).toBe(360 - 240 - 16);
  });

  it("opens upwards when it would end within 16 px of the bottom and there is more room above", () => {
    const p = menuPlacement(anchor(28, 560), 240, 224, 360, 740);
    expect(p.above).toBe(true);
    expect(p.top).toBe(560 - 4 - 224);
    expect(p.top + 224).toBeLessThanOrEqual(560);
  });

  it("scrolls inside when no side has the room", () => {
    const p = menuPlacement(anchor(28, 200), 240, 600, 360, 500);
    expect(p.above).toBe(false);
    expect(p.maxHeight).toBe(500 - 240 - 16);
  });
});

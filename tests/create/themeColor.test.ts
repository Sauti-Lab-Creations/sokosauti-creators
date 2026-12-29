// The status bar colour stack (src/lib/android/themeColor.ts): each screen pushes its colour and
// pops it when it goes, in any order; the bar shows the top, or the app colour #0B0907 when empty.
// Run against a fake <meta name="theme-color">.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  THEME_COLORS,
  createThemeColorStack,
  pushThemeColor,
} from "../../src/lib/android/themeColor";

describe("status bar colour stack", () => {
  function metaFake() {
    const writes: string[] = [];
    return { writes, target: { setAttribute: (_: "content", v: string) => writes.push(v) } };
  }

  it("shows the top of the stack, and the app colour when it is empty", () => {
    const m = metaFake();
    const s = createThemeColorStack(() => m.target);
    expect(s.current()).toBe("#0B0907");
    const popLauncher = s.push(THEME_COLORS.launcher);
    const popMedia = s.push(THEME_COLORS.media);
    expect(s.current()).toBe("#000000");
    popMedia();
    expect(s.current()).toBe("#040403");
    popLauncher();
    expect(s.current()).toBe("#0B0907");
    expect(m.writes).toEqual(["#040403", "#000000", "#040403", "#0B0907"]);
  });

  it("pops in any order, and a second pop does nothing", () => {
    const m = metaFake();
    const s = createThemeColorStack(() => m.target);
    const popLauncher = s.push("#040403");
    const popMedia = s.push("#000000");
    popLauncher();
    expect(s.current()).toBe("#000000");
    popLauncher();
    expect(s.current()).toBe("#000000");
    popMedia();
    expect(s.current()).toBe("#0B0907");
  });

  it("pop() takes the newest colour off, and does nothing on an empty stack", () => {
    const m = metaFake();
    const s = createThemeColorStack(() => m.target);
    s.push(THEME_COLORS.launcher);
    s.push(THEME_COLORS.media);
    s.pop();
    expect(s.current()).toBe("#040403");
    s.pop();
    expect(s.current()).toBe("#0B0907");
    const writes = m.writes.length;
    s.pop();
    expect(m.writes).toHaveLength(writes);
  });

  it("uses the spec's colours, and the root head starts on the app colour", () => {
    expect(THEME_COLORS).toEqual({
      app: "#0B0907",
      launcher: "#040403",
      scrim: "#040403",
      sheet: "#030302",
      appBar: "#14110E",
      media: "#000000",
    });
    const root = readFileSync(new URL("../../src/routes/__root.tsx", import.meta.url), "utf8");
    expect(root).toContain('{ name: "theme-color", content: "#0B0907" }');
    expect(root).toContain(
      '{ name: "viewport", content: "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" }',
    );
  });

  it("reset (the flow closed) brings back the app colour", () => {
    const m = metaFake();
    const s = createThemeColorStack(() => m.target);
    s.push("#040403");
    s.push("#000000");
    s.reset();
    expect(s.current()).toBe("#0B0907");
    expect(m.writes.at(-1)).toBe("#0B0907");
  });

  it("keeps working without a meta, or with one that throws", () => {
    const s = createThemeColorStack(() => null);
    expect(() => s.push("#000000")()).not.toThrow();
    const t = createThemeColorStack(() => ({
      setAttribute: () => {
        throw new Error("detached");
      },
    }));
    expect(() => t.push("#000000")).not.toThrow();
    // The page helper on the server.
    expect(() => pushThemeColor("#040403")()).not.toThrow();
  });
});

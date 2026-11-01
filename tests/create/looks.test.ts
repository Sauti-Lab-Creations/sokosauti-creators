// Looks and Light (create-v3 5.4, 5.5 and 11.1): each look's CSS at strength 0, 50 and 100,
// identities left out, Light at both ends of every slider, the vignette cap, isIdentity and the
// white under a transparent photo. Also the skin-tone rules the looks are held to (D8): only the
// allowed functions, hue-rotate within ±6°, and the retuned Usiku and Soko.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EDIT,
  HUE_LIMIT_DEG,
  LIGHT_TOOLS,
  LOOKS,
  LOOKS_VERSION,
  NO_LIGHT,
  VIGNETTE_MAX,
  cssFilter,
  isIdentity,
  lightOps,
  lightRange,
  lookById,
  opsFor,
  vignetteBackground,
  whiteUnder,
} from "../../src/lib/create/looks";
import type { Light, LookEdit, LookId } from "../../src/components/create/types";

const edit = (look: LookId, strength = 100, light: Partial<Light> = {}): LookEdit => ({
  look,
  strength,
  light: { ...NO_LIGHT, ...light },
});
const css = (e: LookEdit) => cssFilter(opsFor(e).ops);

describe("the looks", () => {
  it("are Original and eight SokoSauti looks, in the panel's order", () => {
    expect(LOOKS.map((l) => l.id)).toEqual([
      "original",
      "jua",
      "pwani",
      "soko",
      "machweo",
      "kahawa",
      "mvua",
      "usiku",
      "kivuli",
    ]);
    expect(LOOKS_VERSION).toBe(1);
    expect(lookById("usiku").name).toBe("Usiku");
  });

  it("use only the allowed functions, hue-rotate within ±6°", () => {
    const allowed = new Set([
      "brightness",
      "contrast",
      "saturate",
      "sepia",
      "grayscale",
      "hue-rotate",
    ]);
    for (const look of LOOKS) {
      for (const op of look.ops) {
        expect(allowed.has(op.fn)).toBe(true);
        if (op.fn === "hue-rotate") expect(Math.abs(op.v)).toBeLessThanOrEqual(HUE_LIMIT_DEG);
      }
      expect(look.vignette).toBeLessThanOrEqual(VIGNETTE_MAX);
    }
  });

  it("at 100 %, read as the tuned table", () => {
    expect(css(edit("original"))).toBe("none");
    expect(css(edit("jua"))).toBe("brightness(1.06) contrast(1.05) saturate(1.15) sepia(0.12)");
    expect(css(edit("pwani"))).toBe(
      "brightness(1.08) contrast(0.94) saturate(1.08) hue-rotate(-5deg)",
    );
    expect(css(edit("soko"))).toBe("contrast(1.03) brightness(1.03) saturate(1.3)");
    expect(css(edit("machweo"))).toBe("sepia(0.25) saturate(1.25) contrast(1.05)");
    expect(css(edit("kahawa"))).toBe("sepia(0.2) contrast(0.9) brightness(1.05) saturate(0.95)");
    expect(css(edit("mvua"))).toBe(
      "saturate(0.85) contrast(0.95) brightness(1.03) hue-rotate(-4deg)",
    );
    expect(css(edit("usiku"))).toBe(
      "contrast(0.98) brightness(0.93) saturate(0.88) hue-rotate(-4deg)",
    );
    expect(css(edit("kivuli"))).toBe("grayscale(1) contrast(1.15) brightness(1.02)");
    expect(opsFor(edit("usiku")).vignette).toBe(0.4);
    expect(opsFor(edit("machweo")).vignette).toBe(0.25);
  });

  it("keep shadows: no look but Kivuli raises contrast past 1.05 (D8, darker skin)", () => {
    for (const look of LOOKS) {
      if (look.id === "kivuli") continue;
      for (const op of look.ops) if (op.fn === "contrast") expect(op.v).toBeLessThanOrEqual(1.05);
    }
  });

  it("at strength 0 are Original", () => {
    for (const look of LOOKS) {
      expect(css(edit(look.id, 0))).toBe("none");
      expect(opsFor(edit(look.id, 0)).vignette).toBe(0);
      expect(isIdentity(edit(look.id, 0))).toBe(true);
    }
  });

  it("at 50 % move each value halfway from its identity", () => {
    expect(css(edit("jua", 50))).toBe(
      "brightness(1.03) contrast(1.025) saturate(1.075) sepia(0.06)",
    );
    expect(css(edit("usiku", 50))).toBe(
      "contrast(0.99) brightness(0.965) saturate(0.94) hue-rotate(-2deg)",
    );
    expect(css(edit("kivuli", 50))).toBe("grayscale(0.5) contrast(1.075) brightness(1.01)");
    expect(opsFor(edit("usiku", 50)).vignette).toBe(0.2);
  });

  it("treat a missing edit as Original", () => {
    expect(opsFor(undefined)).toEqual({ ops: [], vignette: 0 });
    expect(isIdentity(null)).toBe(true);
    expect(isIdentity(DEFAULT_EDIT)).toBe(true);
    expect(isIdentity(edit("jua"))).toBe(false);
  });
});

describe("Light", () => {
  it("has six tools in order, Warmth, Fade and Vignette only adding", () => {
    expect(LIGHT_TOOLS).toEqual([
      "brightness",
      "contrast",
      "saturation",
      "warmth",
      "fade",
      "vignette",
    ]);
    expect(lightRange("brightness")).toEqual({ min: -100, max: 100 });
    expect(lightRange("warmth")).toEqual({ min: 0, max: 100 });
    expect(lightRange("fade")).toEqual({ min: 0, max: 100 });
  });

  it("maps each slider's ends as the spec says", () => {
    expect(cssFilter(lightOps("brightness", -100))).toBe("brightness(0.75)");
    expect(cssFilter(lightOps("brightness", 100))).toBe("brightness(1.25)");
    expect(cssFilter(lightOps("contrast", -100))).toBe("contrast(0.75)");
    expect(cssFilter(lightOps("contrast", 100))).toBe("contrast(1.25)");
    expect(cssFilter(lightOps("saturation", -100))).toBe("saturate(0)");
    expect(cssFilter(lightOps("saturation", 100))).toBe("saturate(1.6)");
    expect(cssFilter(lightOps("warmth", 100))).toBe("sepia(0.3) saturate(1.15)");
    expect(cssFilter(lightOps("fade", 100))).toBe("contrast(0.7) brightness(1.06)");
    expect(lightOps("vignette", 100)).toEqual([]);
    // Out of range is held at the ends; Warmth has no cool side.
    expect(cssFilter(lightOps("warmth", -40))).toBe("none");
    expect(cssFilter(lightOps("brightness", 400))).toBe("brightness(1.25)");
    for (const tool of LIGHT_TOOLS) expect(lightOps(tool, 0)).toEqual([]);
  });

  it("comes after the look, in the tools' order", () => {
    expect(css(edit("soko", 100, { contrast: 12, warmth: 20 }))).toBe(
      "contrast(1.03) brightness(1.03) saturate(1.3) contrast(1.03) sepia(0.06) saturate(1.03)",
    );
    expect(css(edit("original", 100, { fade: 50, brightness: -8 }))).toBe(
      "brightness(0.98) contrast(0.85) brightness(1.03)",
    );
  });

  it("adds to the vignette, capped at 0.6", () => {
    expect(opsFor(edit("original", 100, { vignette: 40 })).vignette).toBe(0.2);
    expect(opsFor(edit("usiku", 100, { vignette: 100 })).vignette).toBe(VIGNETTE_MAX);
    expect(opsFor(edit("usiku", 50, { vignette: 30 })).vignette).toBe(0.35);
    expect(isIdentity(edit("original", 100, { vignette: 10 }))).toBe(false);
  });
});

describe("whiteUnder and the vignette overlay", () => {
  it("is white with no look, and the filtered white otherwise", () => {
    expect(whiteUnder([])).toEqual([255, 255, 255]);
    expect(whiteUnder(opsFor(edit("usiku")).ops)).toEqual([235, 235, 235]);
    const [r, g, b] = whiteUnder(opsFor(edit("kahawa")).ops);
    // Sepia warms white: red over green over blue.
    expect(r).toBeGreaterThanOrEqual(g);
    expect(g).toBeGreaterThanOrEqual(b);
    expect(r).toBeGreaterThan(b);
  });

  it("draws the bake's ellipse, or nothing", () => {
    expect(vignetteBackground(0)).toBeNull();
    expect(vignetteBackground(0.35)).toBe(
      "radial-gradient(ellipse farthest-corner at 50% 50%, rgb(0 0 0 / 0) 55%, rgb(0 0 0 / 0.35) 100%)",
    );
  });
});

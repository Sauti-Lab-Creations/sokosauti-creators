// Photo looks and light (create-v3 5.4 and 5.5): eight original SokoSauti looks, each an ordered
// list of CSS filter functions and a vignette, and six light sliders after them. The same ops drive
// the stage preview (`style.filter`), the bake's `ctx.filter` and the CPU fallback (filterCpu.ts),
// so what the creator sees is what is baked into the posted JPEG, and so what fans, moderation and
// the brand's copy see. Only brightness, contrast, saturate, sepia, grayscale and hue-rotate within
// ±6° are used (no SVG filters: they don't work in a worker's OffscreenCanvas). Pure and tested in
// node (tests/create/looks.test.ts).
//
// Skin tones (release gate D8): every look at 100 % except Kivuli keeps a skin patch's mean L*
// within 6, ΔE2000 at most 8 and its chroma drop at most 25 %, measured on darker-skinned faces in
// daylight, indoors and at night (create-v3/looks/measurements.md). Usiku and Soko were retuned so
// a face in shadow keeps its detail; Mvua and Kahawa so skin keeps its colour (chroma).
import type { Light, LightTool, LookEdit, LookId } from "@/components/create/types";
import { applyToColor, compileChain, type FilterOp } from "./filterCpu";

export type { FilterOp };

/**
 * Bump when a look's values change after photos were baked with it, so a bake can be told apart
 * (nothing stores it today: the look lives only in the files).
 */
export const LOOKS_VERSION = 1;

/** The strongest vignette the look and Light's Vignette add up to. */
export const VIGNETTE_MAX = 0.6;
/** hue-rotate never goes further than this, to protect skin tones. */
export const HUE_LIMIT_DEG = 6;

export type Look = {
  id: LookId;
  /** The look's name, the same in English and Swahili. */
  name: string;
  /** The functions at 100 %, in order. */
  ops: readonly FilterOp[];
  /** The vignette's alpha at 100 %. */
  vignette: number;
};

/** The looks, in the order the panel shows them. Names are original Swahili words. */
export const LOOKS: readonly Look[] = [
  { id: "original", name: "Original", ops: [], vignette: 0 },
  {
    id: "jua",
    name: "Jua",
    ops: [
      { fn: "brightness", v: 1.06 },
      { fn: "contrast", v: 1.05 },
      { fn: "saturate", v: 1.15 },
      { fn: "sepia", v: 0.12 },
    ],
    vignette: 0,
  },
  {
    id: "pwani",
    name: "Pwani",
    ops: [
      { fn: "brightness", v: 1.08 },
      { fn: "contrast", v: 0.94 },
      { fn: "saturate", v: 1.08 },
      { fn: "hue-rotate", v: -5 },
    ],
    vignette: 0,
  },
  {
    id: "soko",
    name: "Soko",
    // Was contrast(1.15): it pushed up to half of a shaded face's darker skin below L* 10.
    ops: [
      { fn: "contrast", v: 1.03 },
      { fn: "brightness", v: 1.03 },
      { fn: "saturate", v: 1.3 },
    ],
    vignette: 0,
  },
  {
    id: "machweo",
    name: "Machweo",
    ops: [
      { fn: "sepia", v: 0.25 },
      { fn: "saturate", v: 1.25 },
      { fn: "contrast", v: 1.05 },
    ],
    vignette: 0.25,
  },
  {
    id: "kahawa",
    name: "Kahawa",
    ops: [
      { fn: "sepia", v: 0.2 },
      { fn: "contrast", v: 0.9 },
      { fn: "brightness", v: 1.05 },
      { fn: "saturate", v: 0.95 },
    ],
    vignette: 0,
  },
  {
    id: "mvua",
    name: "Mvua",
    ops: [
      { fn: "saturate", v: 0.85 },
      { fn: "contrast", v: 0.95 },
      { fn: "brightness", v: 1.03 },
      { fn: "hue-rotate", v: -4 },
    ],
    vignette: 0,
  },
  {
    id: "usiku",
    name: "Usiku",
    // Night by darker edges, a cool cast and lower highlights, not by contrast: contrast(1.2) took
    // a face in shadow to black (owner, 30 Oct 2026). A touch under 1 keeps shadow detail.
    ops: [
      { fn: "contrast", v: 0.98 },
      { fn: "brightness", v: 0.93 },
      { fn: "saturate", v: 0.88 },
      { fn: "hue-rotate", v: -4 },
    ],
    vignette: 0.4,
  },
  {
    id: "kivuli",
    name: "Kivuli",
    ops: [
      { fn: "grayscale", v: 1 },
      { fn: "contrast", v: 1.15 },
      { fn: "brightness", v: 1.02 },
    ],
    vignette: 0,
  },
];

const BY_ID = new Map(LOOKS.map((l) => [l.id, l]));

export function lookById(id: LookId): Look {
  return BY_ID.get(id) ?? LOOKS[0];
}

/** Light at rest: every tool at 0. */
export const NO_LIGHT: Light = Object.freeze({
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  fade: 0,
  vignette: 0,
});

/** A new post's edit: Original, at full strength, no light. */
export const DEFAULT_EDIT: LookEdit = Object.freeze({
  look: "original",
  strength: 100,
  light: NO_LIGHT,
});

/** The Light tools in the panel's order, which is also the order they are applied in. */
export const LIGHT_TOOLS: readonly LightTool[] = [
  "brightness",
  "contrast",
  "saturation",
  "warmth",
  "fade",
  "vignette",
];

/** Each tool's range: Warmth only goes warm, and Fade and Vignette only add. */
export function lightRange(tool: LightTool): { min: number; max: number } {
  return tool === "warmth" || tool === "fade" || tool === "vignette"
    ? { min: 0, max: 100 }
    : { min: -100, max: 100 };
}

const IDENTITY: Record<FilterOp["fn"], number> = {
  brightness: 1,
  contrast: 1,
  saturate: 1,
  sepia: 0,
  grayscale: 0,
  "hue-rotate": 0,
};

/** Four decimals: enough for 8-bit pixels, and the CSS string stays short and stable. */
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function op(fn: FilterOp["fn"], v: number): FilterOp[] {
  const value = fn === "hue-rotate" ? clampTo(v, -HUE_LIMIT_DEG, HUE_LIMIT_DEG) : v;
  const r = round4(value);
  return r === IDENTITY[fn] ? [] : [{ fn, v: r }];
}

/** One Light tool's functions at `value` (create-v3 5.5); none at 0. */
export function lightOps(tool: LightTool, value: number): FilterOp[] {
  const { min, max } = lightRange(tool);
  const n = clampTo(Math.round(value), min, max);
  switch (tool) {
    case "brightness":
      return op("brightness", 1 + 0.0025 * n);
    case "contrast":
      return op("contrast", 1 + 0.0025 * n);
    case "saturation":
      return op("saturate", n < 0 ? 1 + 0.01 * n : 1 + 0.006 * n);
    case "warmth":
      return [...op("sepia", 0.003 * n), ...op("saturate", 1 + 0.0015 * n)];
    case "fade":
      return [...op("contrast", 1 - 0.003 * n), ...op("brightness", 1 + 0.0006 * n)];
    case "vignette":
      return [];
  }
}

/** The edit, or the default when there is none (a draft from before looks). */
export function editOf(edit: LookEdit | null | undefined): LookEdit {
  return edit ?? DEFAULT_EDIT;
}

/**
 * The functions and vignette for an edit: the look at `strength` (each value moved from its
 * identity by strength / 100, identities left out), then Light in its order. The vignette is the
 * look's × strength plus 0.005 per Vignette step, at most 0.6.
 */
export function opsFor(edit: LookEdit | null | undefined): { ops: FilterOp[]; vignette: number } {
  const e = editOf(edit);
  const look = lookById(e.look);
  const s = clampTo(e.strength, 0, 100) / 100;
  const ops: FilterOp[] = [];
  for (const o of look.ops) {
    const i = IDENTITY[o.fn];
    ops.push(...op(o.fn, i + (o.v - i) * s));
  }
  for (const tool of LIGHT_TOOLS) ops.push(...lightOps(tool, e.light[tool]));
  const light = clampTo(Math.round(e.light.vignette), 0, 100);
  const vignette = round4(Math.min(VIGNETTE_MAX, look.vignette * s + 0.005 * light));
  return { ops, vignette };
}

/** The CSS `filter` for ops: "brightness(1.06) contrast(1.05)", or "none". */
export function cssFilter(ops: readonly FilterOp[]): string {
  if (!ops.length) return "none";
  return ops
    .map((o) => (o.fn === "hue-rotate" ? `hue-rotate(${o.v}deg)` : `${o.fn}(${o.v})`))
    .join(" ");
}

/** Whether an edit changes nothing (no function, no vignette): the bake then draws as before. */
export function isIdentity(edit: LookEdit | null | undefined): boolean {
  const { ops, vignette } = opsFor(edit);
  return ops.length === 0 && vignette === 0;
}

/**
 * White through the ops, as 0..255: the JPEG's background under a transparent PNG, so it matches
 * the filtered preview.
 */
export function whiteUnder(ops: readonly FilterOp[]): [number, number, number] {
  const [r, g, b] = applyToColor([1, 1, 1], compileChain(ops));
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

/**
 * The stage's vignette overlay: the same ellipse the bake draws (farthest-corner radii are √2 ×
 * half the box), clear to 55 % and `alpha` black at the corners. Null with no vignette.
 */
export function vignetteBackground(alpha: number): string | null {
  if (!(alpha > 0)) return null;
  return `radial-gradient(ellipse farthest-corner at 50% 50%, rgb(0 0 0 / 0) 55%, rgb(0 0 0 / ${round4(alpha)}) 100%)`;
}

/** Whether the light differs from rest. */
export function lightChanged(light: Light): boolean {
  return LIGHT_TOOLS.some((t) => Math.round(light[t]) !== 0);
}

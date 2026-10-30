// The CPU path for photo looks (create-v3 5.10): the same filter functions the CSS preview and
// `ctx.filter` use, applied to canvas pixels by hand for a phone whose worker canvas ignores
// `ctx.filter` (the 1×1 probe failed). The matrices are the Filter Effects Level 1 ones, in sRGB,
// and every function's result is clamped to 0..1 before the next one runs, as browsers do: without
// the clamp a chain lands up to 29 levels away from the preview (measured, bench/match_results.json).
// Pure and tested in node (tests/create/filterCpu.test.ts).

/** One CSS filter function. `v` is the amount, or degrees for hue-rotate. */
export type FilterOp = {
  fn: "brightness" | "contrast" | "saturate" | "sepia" | "grayscale" | "hue-rotate";
  v: number;
};

/** A function ready to run: a per-channel line (slope, intercept) or a 3×3 colour matrix. */
export type CompiledOp =
  | { kind: "line"; slope: number; intercept: number }
  | { kind: "matrix"; m: readonly number[] };

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The Filter Effects matrix (or line) for one function. */
export function compileOp(op: FilterOp): CompiledOp {
  switch (op.fn) {
    case "brightness":
      return { kind: "line", slope: op.v, intercept: 0 };
    case "contrast":
      return { kind: "line", slope: op.v, intercept: 0.5 - 0.5 * op.v };
    case "saturate": {
      const s = op.v;
      return {
        kind: "matrix",
        // prettier-ignore
        m: [
          0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
          0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
          0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
        ],
      };
    }
    case "sepia": {
      const b = 1 - clamp01(op.v);
      return {
        kind: "matrix",
        // prettier-ignore
        m: [
          0.393 + 0.607 * b, 0.769 - 0.769 * b, 0.189 - 0.189 * b,
          0.349 - 0.349 * b, 0.686 + 0.314 * b, 0.168 - 0.168 * b,
          0.272 - 0.272 * b, 0.534 - 0.534 * b, 0.131 + 0.869 * b,
        ],
      };
    }
    case "grayscale": {
      const b = 1 - clamp01(op.v);
      return {
        kind: "matrix",
        // prettier-ignore
        m: [
          0.2126 + 0.7874 * b, 0.7152 - 0.7152 * b, 0.0722 - 0.0722 * b,
          0.2126 - 0.2126 * b, 0.7152 + 0.2848 * b, 0.0722 - 0.0722 * b,
          0.2126 - 0.2126 * b, 0.7152 - 0.7152 * b, 0.0722 + 0.9278 * b,
        ],
      };
    }
    case "hue-rotate": {
      const a = (op.v * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      return {
        kind: "matrix",
        // prettier-ignore
        m: [
          0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
          0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
          0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
        ],
      };
    }
  }
}

export function compileChain(ops: readonly FilterOp[]): CompiledOp[] {
  return ops.map(compileOp);
}

/**
 * One colour (r, g, b in 0..1) through the chain, clamped after every function (`clampEach`
 * false is only for the test that shows why the clamp must stay).
 */
export function applyToColor(
  rgb: readonly [number, number, number],
  chain: readonly CompiledOp[],
  clampEach = true,
): [number, number, number] {
  let [r, g, b] = rgb;
  for (const op of chain) {
    if (op.kind === "line") {
      r = r * op.slope + op.intercept;
      g = g * op.slope + op.intercept;
      b = b * op.slope + op.intercept;
    } else {
      const m = op.m;
      const R = m[0] * r + m[1] * g + m[2] * b;
      const G = m[3] * r + m[4] * g + m[5] * b;
      const B = m[6] * r + m[7] * g + m[8] * b;
      r = R;
      g = G;
      b = B;
    }
    if (clampEach) {
      r = clamp01(r);
      g = clamp01(g);
      b = clamp01(b);
    }
  }
  return [clamp01(r), clamp01(g), clamp01(b)];
}

/**
 * Applies the chain to RGBA pixels in place (alpha untouched), as `getImageData` gives them. About
 * 90 ms for a posted 12 MP photo (1440 px long edge) at 1× CPU (measured, create-v3 5.10).
 */
export function applyChain(
  data: Uint8ClampedArray,
  ops: readonly FilterOp[],
  clampEach = true,
): void {
  if (!ops.length) return;
  const chain = compileChain(ops);
  const px: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    px[0] = data[i] / 255;
    px[1] = data[i + 1] / 255;
    px[2] = data[i + 2] / 255;
    const [r, g, b] = applyToColor(px, chain, clampEach);
    data[i] = Math.round(r * 255);
    data[i + 1] = Math.round(g * 255);
    data[i + 2] = Math.round(b * 255);
  }
}

// The CPU path for looks (create-v3 5.10 and 11.1): each filter function against the Filter Effects
// matrices worked by hand, the clamp after every function (and why it can't go), and golden pixels
// read back from Chromium's own CSS filters (fixtures/looks-css-golden.json) within 1 level.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  applyChain,
  applyToColor,
  compileChain,
  compileOp,
  type FilterOp,
} from "../../src/lib/create/filterCpu";

const golden = JSON.parse(
  readFileSync(new URL("./fixtures/looks-css-golden.json", import.meta.url), "utf8"),
) as {
  colours: Array<[number, number, number]>;
  cases: Record<string, { filter: string; ops: FilterOp[]; css: Array<[number, number, number]> }>;
};

/** 64 synthetic pixels: a ramp on each channel and some mixed colours. */
const PIXELS: Array<[number, number, number]> = Array.from({ length: 64 }, (_, i) => [
  (i * 4) % 256,
  (i * 37) % 256,
  (i * 101) % 256,
]);

const rgba = (px: Array<[number, number, number]>) =>
  new Uint8ClampedArray(px.flatMap(([r, g, b]) => [r, g, b, 255]));

/** The same function by hand, straight from the Filter Effects Level 1 definitions. */
function byHand(op: FilterOp, [r, g, b]: [number, number, number]): [number, number, number] {
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const mat = (m: number[]) =>
    [
      c(m[0] * r + m[1] * g + m[2] * b),
      c(m[3] * r + m[4] * g + m[5] * b),
      c(m[6] * r + m[7] * g + m[8] * b),
    ] as [number, number, number];
  const a = op.v;
  switch (op.fn) {
    case "brightness":
      return [c(r * a), c(g * a), c(b * a)];
    case "contrast":
      return [c((r - 0.5) * a + 0.5), c((g - 0.5) * a + 0.5), c((b - 0.5) * a + 0.5)];
    case "saturate":
      return mat([
        0.213 + 0.787 * a,
        0.715 - 0.715 * a,
        0.072 - 0.072 * a,
        0.213 - 0.213 * a,
        0.715 + 0.285 * a,
        0.072 - 0.072 * a,
        0.213 - 0.213 * a,
        0.715 - 0.715 * a,
        0.072 + 0.928 * a,
      ]);
    case "sepia":
      return mat([
        0.393 + 0.607 * (1 - a),
        0.769 - 0.769 * (1 - a),
        0.189 - 0.189 * (1 - a),
        0.349 - 0.349 * (1 - a),
        0.686 + 0.314 * (1 - a),
        0.168 - 0.168 * (1 - a),
        0.272 - 0.272 * (1 - a),
        0.534 - 0.534 * (1 - a),
        0.131 + 0.869 * (1 - a),
      ]);
    case "grayscale":
      return mat([
        0.2126 + 0.7874 * (1 - a),
        0.7152 - 0.7152 * (1 - a),
        0.0722 - 0.0722 * (1 - a),
        0.2126 - 0.2126 * (1 - a),
        0.7152 + 0.2848 * (1 - a),
        0.0722 - 0.0722 * (1 - a),
        0.2126 - 0.2126 * (1 - a),
        0.7152 - 0.7152 * (1 - a),
        0.0722 + 0.9278 * (1 - a),
      ]);
    case "hue-rotate": {
      const t = (a * Math.PI) / 180;
      const [cs, sn] = [Math.cos(t), Math.sin(t)];
      return mat([
        0.213 + cs * 0.787 - sn * 0.213,
        0.715 - cs * 0.715 - sn * 0.715,
        0.072 - cs * 0.072 + sn * 0.928,
        0.213 - cs * 0.213 + sn * 0.143,
        0.715 + cs * 0.285 + sn * 0.14,
        0.072 - cs * 0.072 - sn * 0.283,
        0.213 - cs * 0.213 - sn * 0.787,
        0.715 - cs * 0.715 + sn * 0.715,
        0.072 + cs * 0.928 + sn * 0.072,
      ]);
    }
  }
}

describe("each filter function", () => {
  const ops: FilterOp[] = [
    { fn: "brightness", v: 1.25 },
    { fn: "brightness", v: 0.75 },
    { fn: "contrast", v: 1.2 },
    { fn: "contrast", v: 0.9 },
    { fn: "saturate", v: 1.3 },
    { fn: "saturate", v: 0 },
    { fn: "sepia", v: 0.25 },
    { fn: "grayscale", v: 1 },
    { fn: "hue-rotate", v: -5 },
    { fn: "hue-rotate", v: 6 },
  ];
  for (const op of ops) {
    it(`${op.fn}(${op.v}) matches the hand-worked matrix on 64 pixels`, () => {
      const chain = compileChain([op]);
      const data = rgba(PIXELS);
      applyChain(data, [op]);
      PIXELS.forEach((px, i) => {
        const rgb: [number, number, number] = [px[0] / 255, px[1] / 255, px[2] / 255];
        const want = byHand(op, rgb);
        const got = applyToColor(rgb, chain);
        for (let ch = 0; ch < 3; ch++) {
          expect(got[ch]).toBeCloseTo(want[ch], 9);
          // 8-bit pixels are the same values, rounded once.
          expect(data[i * 4 + ch]).toBe(Math.round(got[ch] * 255));
        }
        expect(data[i * 4 + 3]).toBe(255);
      });
    });
  }

  it("compiles brightness and contrast to lines and the rest to matrices", () => {
    expect(compileOp({ fn: "brightness", v: 1.1 })).toEqual({
      kind: "line",
      slope: 1.1,
      intercept: 0,
    });
    expect(compileOp({ fn: "contrast", v: 1.2 })).toMatchObject({ kind: "line", slope: 1.2 });
    expect(compileOp({ fn: "saturate", v: 1 }).kind).toBe("matrix");
    // Identity amounts leave a colour as it was.
    for (const op of [
      { fn: "saturate", v: 1 },
      { fn: "sepia", v: 0 },
      { fn: "grayscale", v: 0 },
      { fn: "hue-rotate", v: 0 },
    ] as FilterOp[]) {
      const out = applyToColor([0.3, 0.5, 0.7], compileChain([op]));
      out.forEach((v, i) => expect(v).toBeCloseTo([0.3, 0.5, 0.7][i], 2));
    }
  });

  it("leaves pixels alone with no ops", () => {
    const data = rgba(PIXELS);
    applyChain(data, []);
    expect(Array.from(data)).toEqual(Array.from(rgba(PIXELS)));
  });
});

describe("the clamp after every function", () => {
  it("can't be removed: without it a chain lands more than 10 levels away", () => {
    // contrast pushes a bright red past 1 before saturate mixes channels: clamped there, the
    // browser's answer; unclamped, the overflow leaks into green and blue.
    const ops: FilterOp[] = [
      { fn: "brightness", v: 1.06 },
      { fn: "contrast", v: 1.12 },
      { fn: "saturate", v: 1.2 },
      { fn: "sepia", v: 0.12 },
    ];
    const clamped = rgba(PIXELS);
    const loose = rgba(PIXELS);
    applyChain(clamped, ops);
    applyChain(loose, ops, false);
    let max = 0;
    for (let i = 0; i < clamped.length; i++) max = Math.max(max, Math.abs(clamped[i] - loose[i]));
    expect(max).toBeGreaterThan(10);
  });
});

describe("golden pixels from Chromium's CSS filters", () => {
  const names = Object.keys(golden.cases);

  it("covers every look at 100 % and 50 %, and Light at its ends", () => {
    expect(names).toEqual(
      expect.arrayContaining(["jua@100", "usiku@50", "kivuli@100", "warmth+100", "fade+100"]),
    );
    expect(names.length).toBe(24);
  });

  for (const name of names) {
    it(`${name}: within 1 level of the browser`, () => {
      const c = golden.cases[name];
      const data = rgba(golden.colours);
      applyChain(data, c.ops);
      c.css.forEach((px, i) => {
        for (let ch = 0; ch < 3; ch++) {
          expect(Math.abs(data[i * 4 + ch] - px[ch])).toBeLessThanOrEqual(1);
        }
      });
    });
  }
});

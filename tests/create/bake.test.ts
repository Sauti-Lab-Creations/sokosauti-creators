// The photo bake (create-v3 5.10) on a fake canvas: the 1×1 `ctx.filter` probe and its cache, the
// look drawn through `ctx.filter` over a white filtered like the photo, the CPU fallback when the
// probe fails, the rotation's one transform, the vignette, and a plain photo drawn as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canvasFilterWorks,
  probePasses,
  runImageJob,
  setFilterPathForTest,
  type ImageJob,
} from "../../src/lib/create/compressImage";
import { applyChain } from "../../src/lib/create/filterCpu";
import { NO_LIGHT, cssFilter, opsFor, whiteUnder } from "../../src/lib/create/looks";

/** What the fake canvas does: honour `ctx.filter` or not, or have no 2D context at all. */
const env = { honour: true, noContext: false };
let canvases: FakeCanvas[] = [];

type Rgba = [number, number, number, number];
type Bitmap = { width: number; height: number; color: Rgba; close: () => void };

class FakeCtx {
  filter = "none";
  fillStyle: unknown = "#000";
  log: unknown[][] = [];
  /** Every pixel of this fake is the same colour. */
  pixel: Rgba = [0, 0, 0, 0];
  constructor(readonly canvas: FakeCanvas) {}
  fillRect(...a: number[]) {
    this.log.push(["fillRect", this.fillStyle, ...a]);
    const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(String(this.fillStyle));
    if (m) this.pixel = [+m[1], +m[2], +m[3], 255];
  }
  drawImage(src: FakeCanvas | Bitmap, ...a: number[]) {
    this.log.push(["drawImage", this.filter, ...a]);
    const from = src instanceof FakeCanvas ? src.ctx.pixel : src.color;
    // The probe: a canvas that honours brightness(2) doubles the grey.
    const k = env.honour && this.filter === "brightness(2)" ? 2 : 1;
    this.pixel = from.map((c, i) => (i < 3 ? Math.min(255, c * k) : c)) as Rgba;
  }
  setTransform(...m: number[]) {
    this.log.push(["setTransform", ...m]);
  }
  getImageData(_x: number, _y: number, w: number, h: number) {
    this.log.push(["getImageData"]);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data.set(this.pixel, i);
    return { data, width: w, height: h };
  }
  putImageData(img: { data: Uint8ClampedArray }) {
    this.log.push(["putImageData", Array.from(img.data.slice(0, 4))]);
  }
  save() {}
  restore() {}
  translate() {}
  scale() {}
  createRadialGradient(...a: number[]) {
    const stops: Array<[number, string]> = [];
    this.log.push(["gradient", a, stops]);
    return { addColorStop: (at: number, c: string) => stops.push([at, c]) };
  }
}

class FakeCanvas {
  ctx: FakeCtx;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.ctx = new FakeCtx(this);
    canvases.push(this);
  }
  getContext() {
    if (env.noContext) throw new Error("No 2D context");
    return this.ctx;
  }
  async convertToBlob(o: { type: string }) {
    return new Blob([new Uint8Array(8)], { type: o.type });
  }
}

/** The canvas the photo was drawn into (the probe's are 1×1). */
const output = () => canvases.find((c) => c.width > 1)!;
const calls = (name: string) => output().ctx.log.filter((l) => l[0] === name);

function compress(over: Partial<Extract<ImageJob, { op: "compress" }>> = {}): ImageJob {
  return {
    op: "compress",
    // Not a JPEG, PNG or WebP header: the photo is decoded whole, as a 4000 × 3000 bitmap.
    file: new Blob([new Uint8Array(64)]),
    crop: null,
    ratio: 0.8,
    maxEdge: 1440,
    quality: 0.85,
    ...over,
  };
}

const usiku = opsFor({ look: "usiku", strength: 100, light: NO_LIGHT });

beforeEach(() => {
  env.honour = true;
  env.noContext = false;
  canvases = [];
  setFilterPathForTest(null);
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
  vi.stubGlobal(
    "createImageBitmap",
    async (): Promise<Bitmap> => ({
      width: 4000,
      height: 3000,
      color: [120, 90, 60, 255],
      close() {},
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  setFilterPathForTest(null);
});

describe("the ctx.filter probe (5.10)", () => {
  it("passes when brightness(2) takes the grey to 190 or more", () => {
    expect(probePasses(200)).toBe(true);
    expect(probePasses(190)).toBe(true);
    expect(probePasses(189)).toBe(false);
    expect(probePasses(100)).toBe(false);
  });

  it("runs once per kind of canvas and remembers the answer", () => {
    expect(canvasFilterWorks(false)).toBe(true);
    const made = canvases.length;
    env.honour = false;
    expect(canvasFilterWorks(false)).toBe(true);
    expect(canvases.length).toBe(made);
    // The software canvas is probed on its own.
    expect(canvasFilterWorks(true)).toBe(false);
  });

  it("a canvas that ignores the filter, or throws, gets the CPU path", () => {
    env.honour = false;
    expect(canvasFilterWorks(false)).toBe(false);
    setFilterPathForTest(null);
    env.honour = true;
    env.noContext = true;
    expect(canvasFilterWorks(false)).toBe(false);
  });
});

describe("the bake", () => {
  it("draws the look through ctx.filter, over a white filtered the same, then the vignette", async () => {
    const r = await runImageJob(compress({ look: usiku }));
    expect(r.filter).toBe("ctx");
    // 4000 × 3000 at 4:5 is 2400 × 3000, posted at 1440 on the long edge.
    expect({ width: r.width, height: r.height }).toEqual({ width: 1152, height: 1440 });
    const [bg] = calls("fillRect");
    const [wr, wg, wb] = whiteUnder(usiku.ops);
    expect(bg).toEqual(["fillRect", `rgb(${wr}, ${wg}, ${wb})`, 0, 0, 1152, 1440]);
    // The photo is drawn through the look, and nothing is read back.
    const [draw] = calls("drawImage");
    expect(draw[1]).toBe(cssFilter(usiku.ops));
    expect(output().ctx.filter).toBe("none");
    expect(calls("getImageData")).toHaveLength(0);
    const [grad] = calls("gradient");
    expect(grad[1]).toEqual([0, 0, 0, 0, 0, Math.SQRT2]);
    expect(grad[2]).toEqual([
      [0.55, "rgba(0, 0, 0, 0)"],
      [1, "rgba(0, 0, 0, 0.4)"],
    ]);
  });

  it("without ctx.filter, runs the same functions on the pixels it drew", async () => {
    env.honour = false;
    const r = await runImageJob(compress({ look: usiku }));
    expect(r.filter).toBe("cpu");
    // White under, unfiltered (the chain filters it with the photo), and no filter on the draw.
    expect(calls("fillRect")[0][1]).toBe("rgb(255, 255, 255)");
    expect(calls("drawImage")[0][1]).toBe("none");
    const want = new Uint8ClampedArray([120, 90, 60, 255]);
    applyChain(want, usiku.ops);
    expect(calls("putImageData")[0][1]).toEqual(Array.from(want));
  });

  it("turns the photo with one transform, cropping in turned pixels from the file's own", async () => {
    const r = await runImageJob(compress({ rotation: 90 }));
    // 4000 × 3000 turned is 3000 × 4000; 4:5 centred inside it is 3000 × 3750.
    expect({ srcWidth: r.srcWidth, srcHeight: r.srcHeight }).toEqual({
      srcWidth: 3000,
      srcHeight: 4000,
    });
    expect({ width: r.width, height: r.height }).toEqual({ width: 1152, height: 1440 });
    expect(calls("setTransform")[0]).toEqual(["setTransform", 0, 1, -1, 0, 1152, 0]);
    // The source rectangle (125, 0, 3750, 3000) drawn into the box before the turn.
    expect(calls("drawImage")[0].slice(2)).toEqual([125, 0, 3750, 3000, 0, 0, 1440, 1152]);
    expect(r.filter).toBeUndefined();
  });

  it("a photo with no look is drawn as before: white under it, no filter, no vignette", async () => {
    const r = await runImageJob(compress({ look: null }));
    expect(r.filter).toBeUndefined();
    expect(calls("fillRect")[0][1]).toBe("rgb(255, 255, 255)");
    expect(calls("drawImage")[0][1]).toBe("none");
    expect(calls("gradient")).toHaveLength(0);
    // No probe either: nothing needed one.
    expect(canvases).toHaveLength(1);
  });
});

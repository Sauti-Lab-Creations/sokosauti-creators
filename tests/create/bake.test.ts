// The photo bake (create-v3 5.10) on a fake canvas: the `ctx.filter` probe on the bake's kind of
// canvas and its cache, the CPU path it ships on (BAKE_CTX_FILTER), the look drawn through
// `ctx.filter` over a white filtered like the photo, the CPU path when the probe fails, the
// rotation's one transform, the vignette, a plain photo drawn as before, the crop scaled into a
// decode the phone made smaller than the file's header says, and (owner, 30 Oct 2026) a photo baked
// whole (1 Nov 2026: at its own shape, with no matte or soft fill in the file), on the worker's
// canvas, the CPU look path and the main thread's software canvas.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BAKE_CTX_FILTER,
  HOME_SPAN,
  PHOTO_MAX_EDGE,
  WHOLE_MAX_EDGE,
  canvasFilterWorks,
  fitLongEdge,
  probePasses,
  runImageJob,
  sameShape,
  setFilterPathForTest,
  wholeLongEdge,
  type ImageJob,
} from "../../src/lib/create/compressImage";
import { applyChain } from "../../src/lib/create/filterCpu";
import { NO_LIGHT, cssFilter, opsFor, whiteUnder } from "../../src/lib/create/looks";
import { PHOTO_MATTE } from "../../src/lib/media/frames";

/** What the fake canvas does: honour `ctx.filter` or not, or have no 2D context at all. */
const env = {
  honour: true,
  noContext: false,
  /** A whole decode's size (a phone that caps decodes hands back less than the file holds). */
  whole: { width: 4000, height: 3000 },
  /** Every decode's options. */
  decodes: [] as Array<Record<string, unknown> | undefined>,
};
let canvases: FakeCanvas[] = [];

type Rgba = [number, number, number, number];
type Bitmap = { width: number; height: number; color: Rgba; close: () => void };

class FakeCtx {
  filter = "none";
  fillStyle: unknown = "#000";
  imageSmoothingQuality = "low";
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
    this.log.push(["smoothing", this.imageSmoothingQuality]);
    const from = src instanceof FakeCanvas ? src.ctx.pixel : src.color;
    // The probe: a canvas that honours brightness(2) doubles the grey.
    const k = env.honour && this.filter === "brightness(2)" ? 2 : 1;
    this.pixel = from.map((c, i) => (i < 3 ? Math.min(255, c * k) : c)) as Rgba;
  }
  setTransform(...m: number[]) {
    this.log.push(["setTransform", ...m]);
  }
  getImageData(_x: number, _y: number, w: number, h: number) {
    this.log.push(["getImageData", _x, _y, w, h]);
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
    public width: number,
    public height: number,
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

/** A document canvas (the main thread's software canvas): sized after it is made. */
class DocCanvas extends FakeCanvas {
  constructor() {
    super(0, 0);
  }
  toBlob(done: (b: Blob) => void, type: string) {
    done(new Blob([new Uint8Array(8)], { type }));
  }
}

/** The canvas the photo was drawn into (no probe runs in the bake's tests). */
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
  env.whole = { width: 4000, height: 3000 };
  env.decodes = [];
  canvases = [];
  setFilterPathForTest(null);
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
  vi.stubGlobal(
    "createImageBitmap",
    async (_: Blob, o?: { resizeWidth?: number; resizeHeight?: number }): Promise<Bitmap> => {
      env.decodes.push(o);
      return {
        width: o?.resizeWidth ?? env.whole.width,
        height: o?.resizeHeight ?? env.whole.height,
        color: [120, 90, 60, 255],
        close() {},
      };
    },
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
    // The filter is drawn on a canvas made as the bake's is, big enough to be one, then read back
    // through a 1×1 canvas.
    expect(canvases.map((c) => [c.width, c.height])).toEqual([
      [256, 256],
      [256, 256],
      [1, 1],
    ]);
    expect(canvases[1].ctx.log.find((l) => l[0] === "drawImage")?.[1]).toBe("brightness(2)");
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
  it("ships every look on the CPU path, with no probe, until D2 passes on the phones", async () => {
    expect(BAKE_CTX_FILTER).toBe(false);
    const r = await runImageJob(compress({ look: usiku }));
    expect(r.filter).toBe("cpu");
    expect(canvases).toHaveLength(1);
  });

  it("draws the look through ctx.filter, over a white filtered the same, then the vignette", async () => {
    setFilterPathForTest("ctx");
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

  it("averages as it shrinks the photo, as the stage's <img> does", async () => {
    await runImageJob(compress());
    expect(calls("smoothing")).toEqual([["smoothing", "high"]]);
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

/** A JPEG whose header says `w` × `h` (the fixture's frame header, made bigger). */
function jpeg(w: number, h: number): Blob {
  const b = new Uint8Array(
    readFileSync(new URL("./fixtures/images/plain-30x20.jpg", import.meta.url)),
  );
  for (let i = 2; i + 9 < b.length; i += 2 + ((b[i + 2] << 8) | b[i + 3])) {
    if (b[i + 1] === 0xc0) {
      new DataView(b.buffer).setUint16(i + 5, h);
      new DataView(b.buffer).setUint16(i + 7, w);
      break;
    }
  }
  return new Blob([b], { type: "image/jpeg" });
}

describe("the crop, in the header's pixels, on a decode of another size", () => {
  it("knows a bitmap of the header's shape at any scale, and not one turned the other way", () => {
    expect(sameShape(4000, 3000, 4000, 3000)).toBe(true);
    expect(sameShape(2000, 1500, 4000, 3000)).toBe(true);
    expect(sameShape(716, 537, 4000, 3000)).toBe(true);
    expect(sameShape(3000, 4000, 4000, 3000)).toBe(false);
    expect(sameShape(4000, 3000, 0, 0)).toBe(false);
  });

  it("at Post decodes whole, whatever the photo's size", async () => {
    await runImageJob(compress({ file: jpeg(8160, 6120) }));
    expect(env.decodes).toEqual([{ imageOrientation: "from-image" }]);
  });

  it("scales the creator's frame into a whole decode the phone capped (Android, 1 GB)", async () => {
    // The stage framed the right edge of a 4000 × 3000 photo at 4:5; the phone decodes 2000 × 1500.
    env.whole = { width: 2000, height: 1500 };
    const r = await runImageJob(
      compress({ file: jpeg(4000, 3000), crop: { x: 1600, y: 0, w: 2400, h: 3000 } }),
    );
    expect({ srcWidth: r.srcWidth, srcHeight: r.srcHeight }).toEqual({
      srcWidth: 4000,
      srcHeight: 3000,
    });
    expect({ width: r.width, height: r.height }).toEqual({ width: 1152, height: 1440 });
    expect(calls("drawImage")[0].slice(2, 6)).toEqual([800, 0, 1200, 1500]);
  });

  it("a preview reports the header's size from a capped or resized decode alike", async () => {
    env.whole = { width: 2000, height: 1500 };
    const preview: ImageJob = { op: "preview", file: jpeg(4000, 3000), width: 716, quality: 0.8 };
    const r = await runImageJob(preview);
    expect(env.decodes[0]).toMatchObject({ resizeWidth: 716, resizeHeight: 537 });
    expect({ srcWidth: r.srcWidth, srcHeight: r.srcHeight }).toEqual({
      srcWidth: 4000,
      srcHeight: 3000,
    });
  });

  it("goes by the bitmap when its shape isn't the header's", async () => {
    // The header can't be trusted for this file (turned the other way): the bitmap is the source.
    env.whole = { width: 3000, height: 4000 };
    const r = await runImageJob(compress({ file: jpeg(4000, 3000) }));
    expect({ srcWidth: r.srcWidth, srcHeight: r.srcHeight }).toEqual({
      srcWidth: 3000,
      srcHeight: 4000,
    });
  });
});

describe("a whole photo, baked at its own shape with no matte (owner, 30 Oct and 1 Nov 2026)", () => {
  // Home's card fills with the file and trims what doesn't fit ("B Instagram 4:5"), so black baked
  // into the pixels would show there: the file is the photo and nothing else, whatever R is.
  it("keeps all of a 4:3 photo in a 4:3 JPEG: no matte, every pixel the photo's", async () => {
    const r = await runImageJob(compress({ fit: "contain", ratio: 4 / 3 }));
    // 4000 × 3000 alone (R 4:3: Home shows it whole) posted at 1440 on the long edge, its own shape.
    expect({ width: r.width, height: r.height }).toEqual({ width: 1440, height: 1080 });
    expect(canvases).toHaveLength(1);
    expect(calls("drawImage")).toHaveLength(1);
    // White under the photo (JPEG has no transparency) over the whole JPEG, and no matte anywhere.
    expect(calls("fillRect")).toEqual([["fillRect", "rgb(255, 255, 255)", 0, 0, 1440, 1080]]);
    expect(output().ctx.log.some((l) => l[0] === "fillRect" && l[1] === PHOTO_MATTE)).toBe(false);
    expect(calls("setTransform")[0]).toEqual(["setTransform", 1, 0, 0, 1, 0, 0]);
    expect(calls("drawImage")[0].slice(2)).toEqual([0, 0, 4000, 3000, 0, 0, 1440, 1080]);
  });

  // The phone photos #40 baked into a 4:5 file with black beside them: [name, w, h, posted]. Each
  // covers Home's 4:5 card 1080 px wide (Instagram's width) without enlarging: Home's cover draws
  // it across the card's full width (1080 device px on a 360 px phone at 3×).
  const TALL: Array<[string, number, number, [number, number]]> = [
    ["3:4", 3024, 4032, [1080, 1440]],
    ["9:16", 1080, 1920, [1080, 1920]],
    ["9:16 (4K)", 2160, 3840, [1080, 1920]],
    ["9:19.5", 1080, 2340, [1080, 2340]],
    ["9:20", 1080, 2400, [1080, 2400]],
    // A smaller source is never enlarged.
    ["9:19.5 (900 wide)", 900, 1950, [900, 1950]],
    ["9:16 (720p)", 720, 1280, [720, 1280]],
    // Past 9:20 the long edge stops at 2400 (a 1:4 scrolling screenshot is 600 wide).
    ["1:4", 1080, 4320, [600, 2400]],
  ];
  it.each(TALL)(
    "keeps a %s phone photo whole at its own shape: no matte in the file",
    async (_, w, h, [ow, oh]) => {
      env.whole = { width: w, height: h };
      const r = await runImageJob(compress({ fit: "contain", ratio: 0.8 }));
      expect({ width: r.width, height: r.height }).toEqual({ width: ow, height: oh });
      expect(r.width / r.height).toBeCloseTo(w / h, 2);
      expect({ srcWidth: r.srcWidth, srcHeight: r.srcHeight }).toEqual({
        srcWidth: w,
        srcHeight: h,
      });
      // One fill, over the whole JPEG, and it is the white under the photo, never black.
      expect(calls("fillRect")).toEqual([["fillRect", "rgb(255, 255, 255)", 0, 0, ow, oh]]);
      // The whole bitmap, drawn over the whole JPEG: the photo is every pixel of the file.
      expect(calls("drawImage")).toHaveLength(1);
      expect(calls("drawImage")[0].slice(2)).toEqual([0, 0, w, h, 0, 0, ow, oh]);
    },
  );

  // [name, w, h, R (the card), posted]: wide photos cover Home's card at its full height.
  const WIDE: Array<[string, number, number, number, [number, number]]> = [
    // Alone, inside 4:5 to 1.91: Home shows all of it, 1440 on the long edge as before.
    ["16:9 alone", 3840, 2160, 16 / 9, [1440, 810]],
    ["1.91 alone", 3820, 2000, 1.91, [1440, 754]],
    // A panorama: the 1.91 card is 565 px tall at 1080 wide, so the file is 566 tall.
    ["4:1 panorama", 6000, 1500, 1.91, [2262, 566]],
    // A 16:9 slide in a 4:5 carousel's card covers its height: 1350 tall, 2400 long (the cap).
    ["16:9 slide in 4:5", 3840, 2160, 0.8, [2400, 1350]],
    ["1:1 slide in 4:5", 3000, 3000, 0.8, [1440, 1440]],
    ["4:3 slide in 4:5", 4000, 3000, 0.8, [1800, 1350]],
  ];
  it.each(WIDE)(
    "sizes a %s photo to cover Home's card, whole and never enlarged",
    async (_, w, h, card, [ow, oh]) => {
      env.whole = { width: w, height: h };
      const r = await runImageJob(compress({ fit: "contain", ratio: card }));
      expect({ width: r.width, height: r.height }).toEqual({ width: ow, height: oh });
      expect(calls("drawImage")[0].slice(2)).toEqual([0, 0, w, h, 0, 0, ow, oh]);
      expect(calls("fillRect")).toEqual([["fillRect", "rgb(255, 255, 255)", 0, 0, ow, oh]]);
    },
  );

  it("wholeLongEdge: covers Home's card 1080 wide, at least 1440, at most 2400", () => {
    expect(HOME_SPAN).toBe(1080);
    expect(WHOLE_MAX_EDGE).toBe(2400);
    expect(wholeLongEdge(1080, 1920, 0.8)).toBe(1920);
    expect(wholeLongEdge(1080, 2340, 0.8)).toBe(2340);
    expect(wholeLongEdge(1080, 21600, 0.8)).toBe(2400);
    expect(wholeLongEdge(3024, 4032, 0.8)).toBe(1440);
    expect(wholeLongEdge(4000, 3000, 4 / 3)).toBe(1440);
    // No size or no card: 1440, as before.
    expect(wholeLongEdge(0, 0, 0.8)).toBe(1440);
    expect(wholeLongEdge(1080, 1920, 0)).toBe(1440);
    // A crop (fit cover) is not sized this way: still 1440 on the long edge.
    expect(fitLongEdge(2400, 3000, PHOTO_MAX_EDGE)).toEqual({ width: 1152, height: 1440 });
  });

  it("turns a whole photo with the same transform, over the whole JPEG", async () => {
    const r = await runImageJob(compress({ fit: "contain", rotation: 90 }));
    // Turned, 3000 × 4000: posted 1080 × 1440, its own shape.
    expect({ width: r.width, height: r.height }).toEqual({ width: 1080, height: 1440 });
    expect(calls("setTransform")[0]).toEqual(["setTransform", 0, 1, -1, 0, 1080, 0]);
    expect(calls("drawImage")[0].slice(2)).toEqual([0, 0, 4000, 3000, 0, 0, 1440, 1080]);
  });

  it("puts the look over every pixel on the CPU path it ships on: they are all the photo's", async () => {
    const r = await runImageJob(compress({ fit: "contain", ratio: 4 / 3, look: usiku }));
    expect(r.filter).toBe("cpu");
    expect(calls("drawImage")).toHaveLength(1);
    expect(calls("drawImage")[0][1]).toBe("none");
    expect(calls("getImageData")).toEqual([["getImageData", 0, 0, 1440, 1080]]);
    const read = output().ctx.log.findIndex((l) => l[0] === "getImageData");
    const lastDraw = output()
      .ctx.log.map((l) => l[0])
      .lastIndexOf("drawImage");
    expect(read).toBeGreaterThan(lastDraw);
  });

  it("draws the photo through ctx.filter when that path is on, still with no matte", async () => {
    setFilterPathForTest("ctx");
    const r = await runImageJob(compress({ fit: "contain", look: usiku }));
    expect(r.filter).toBe("ctx");
    expect(output().ctx.log.some((l) => l[0] === "fillRect" && l[1] === PHOTO_MATTE)).toBe(false);
    expect(calls("drawImage")[0][1]).toBe(cssFilter(usiku.ops));
  });

  it("is made the same on the main thread's software canvas", async () => {
    vi.stubGlobal("document", { createElement: () => new DocCanvas() });
    const r = await runImageJob(compress({ fit: "contain", ratio: 4 / 3 }), { software: true });
    expect({ width: r.width, height: r.height }).toEqual({ width: 1440, height: 1080 });
    expect(canvases.every((c) => c instanceof DocCanvas)).toBe(true);
    expect(calls("drawImage")).toHaveLength(1);
    expect(calls("drawImage")[0].slice(2)).toEqual([0, 0, 4000, 3000, 0, 0, 1440, 1080]);
    expect(calls("fillRect")).toEqual([["fillRect", "rgb(255, 255, 255)", 0, 0, 1440, 1080]]);
  });

  it("a crop of the creator's (fit cover) is drawn as before: R's shape, no fill", async () => {
    const r = await runImageJob(compress({ crop: { x: 0, y: 0, w: 2400, h: 3000 } }));
    expect({ width: r.width, height: r.height }).toEqual({ width: 1152, height: 1440 });
    expect(calls("drawImage")).toHaveLength(1);
    expect(canvases).toHaveLength(1);
  });

  it("has no matte left in the bake's source", () => {
    const src = readFileSync(
      new URL("../../src/lib/create/compressImage.ts", import.meta.url),
      "utf8",
    );
    expect(src).not.toMatch(/PHOTO_MATTE|wholeBox/);
  });
});

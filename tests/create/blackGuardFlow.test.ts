// The black guard's decisions (create-v3 2.6) on a fake canvas, worker and decoder whose pictures
// are known by region: a dark crop of a photo with light at its edges posts as the stage showed it,
// a worker that draws black is left for the session while a dark photo keeps it, a GIF's black
// first frame is no "black photo", and the 16 × 16 read is averaged. Each test loads the module
// afresh, since the worker's state lasts a session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

type Rgb = [number, number, number];
/** A region of a picture, 0 to 1 across and down. */
type Region = { x0: number; y0: number; x1: number; y1: number };
/** A picture: the brightest colour in a region. */
type Picture = (r: Region) => Rgb;
type Bitmap = { width: number; height: number; pic: Picture; close: () => void };

const DARK: Rgb = [2, 2, 2];
const LIGHT: Rgb = [200, 190, 170];
const flat =
  (c: Rgb): Picture =>
  () =>
    c;
/** All dark but for light bands at the left and right edges (the night-edges photo). */
const nightEdges: Picture = (r) => (r.x0 < 0.13 || r.x1 > 0.87 ? LIGHT : DARK);

/** What each blob shows, and what the fakes do. */
const pictures = new WeakMap<Blob, { width: number; height: number; pic: Picture }>();
const env = {
  /** The worker's canvas hands back black (a weak GPU). */
  gpuBlack: false,
  /** A whole decode of the photo comes back black, a resized one doesn't (a broken decoder). */
  wholeBlack: false,
  /** imageSmoothingQuality on each 16 × 16 read. */
  guardReads: [] as string[],
};

class FakeCtx {
  pic: Picture = flat([0, 0, 0]);
  fillStyle: unknown = "#000";
  filter = "none";
  imageSmoothingEnabled = false;
  imageSmoothingQuality = "low";
  constructor(readonly canvas: FakeCanvas) {}
  fillRect() {
    const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(String(this.fillStyle));
    if (m) this.pic = flat([+m[1], +m[2], +m[3]]);
  }
  drawImage(src: FakeCanvas | Bitmap, ...a: number[]) {
    const from = src instanceof FakeCanvas ? src.ctx.pic : src.pic;
    const [sx, sy, sw, sh] = a.length === 8 ? a : [0, 0, src.width, src.height];
    const n = {
      x0: sx / src.width,
      y0: sy / src.height,
      x1: (sx + sw) / src.width,
      y1: (sy + sh) / src.height,
    };
    if (this.canvas.width === 16) env.guardReads.push(this.imageSmoothingQuality);
    this.pic = (r) =>
      from({
        x0: n.x0 + r.x0 * (n.x1 - n.x0),
        y0: n.y0 + r.y0 * (n.y1 - n.y0),
        x1: n.x0 + r.x1 * (n.x1 - n.x0),
        y1: n.y0 + r.y1 * (n.y1 - n.y0),
      });
  }
  getImageData(_x: number, _y: number, w: number, h: number) {
    const c = this.pic({ x0: 0, y0: 0, x1: 1, y1: 1 });
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < data.length; i += 4) data.set([...c, 255], i);
    return { data, width: w, height: h };
  }
  putImageData() {}
  setTransform() {}
  save() {}
  restore() {}
  translate() {}
  scale() {}
  createRadialGradient() {
    return { addColorStop() {} };
  }
}

class FakeCanvas {
  ctx: FakeCtx;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.ctx = new FakeCtx(this);
  }
  getContext() {
    return this.ctx;
  }
  async convertToBlob() {
    const blob = new Blob([new Uint8Array(8)], { type: "image/jpeg" });
    pictures.set(blob, { width: this.width, height: this.height, pic: this.ctx.pic });
    return blob;
  }
}

/** A 3000 × 2000 JPEG header (the fixture's SOF made bigger), so previews decode resized. */
function photo(pic: Picture): Blob {
  const b = new Uint8Array(
    readFileSync(new URL("./fixtures/images/plain-30x20.jpg", import.meta.url)),
  );
  for (let i = 2; i + 9 < b.length; ) {
    const marker = b[i + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      new DataView(b.buffer).setUint16(i + 5, 2000);
      new DataView(b.buffer).setUint16(i + 7, 3000);
      break;
    }
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  const blob = new Blob([b], { type: "image/jpeg" });
  pictures.set(blob, { width: 3000, height: 2000, pic });
  return blob;
}

async function fakeBitmap(
  src: Blob,
  opts?: { resizeWidth?: number; resizeHeight?: number },
): Promise<Bitmap> {
  const p = pictures.get(src);
  if (!p) throw new Error("not a picture");
  const whole = !opts?.resizeWidth;
  return {
    width: opts?.resizeWidth ?? p.width,
    height: opts?.resizeHeight ?? p.height,
    pic: whole && env.wholeBlack && p.width === 3000 ? flat([0, 0, 0]) : p.pic,
    close() {},
  };
}

type Mod = typeof import("../../src/lib/create/compressImage");
let mod: Mod;

/** The photo worker, run in this thread: the same jobs, and black output while `gpuBlack`. */
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage({ id, job }: { id: number; job: Parameters<Mod["runImageJob"]>[0] }) {
    void mod.runImageJob(job).then(async (r) => {
      let blob = r.blob;
      if (env.gpuBlack) {
        blob = new Blob([new Uint8Array(8)], { type: "image/jpeg" });
        pictures.set(blob, { width: r.width, height: r.height, pic: flat([0, 0, 0]) });
      }
      this.onmessage?.({ data: { id, ok: true, ...r, blob } });
    });
  }
  terminate() {}
}

const previewJob = (file: Blob) => ({ op: "preview", file, width: 300, quality: 0.8 }) as const;

beforeEach(async () => {
  env.gpuBlack = false;
  env.wholeBlack = false;
  env.guardReads = [];
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
  vi.stubGlobal("createImageBitmap", fakeBitmap);
  vi.stubGlobal("Worker", FakeWorker);
  vi.resetModules();
  mod = await import("../../src/lib/create/compressImage");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the black guard on a prepared photo", () => {
  it("posts a crop that is all night, from a photo with light at its edges, as the stage showed it", async () => {
    const file = photo(nightEdges);
    // The stage's preview isn't black: its edges are light.
    const stage = await mod.decodePreview(file, 300);
    expect(stage.black).toBe(false);
    // The 4:5 centre crop is all dark, in the worker and on the software canvas alike.
    const posted = await mod.compressPhoto(file, null, 0.8, { black: false });
    expect(posted).toMatchObject({ width: 1152, height: 1440 });
    // The worker drew what the software canvas drew: it is kept.
    expect((await mod.imageJob(previewJob(file))).path).toBe("worker");
  });

  it("keeps a whole photo's light edges in the posted file: no black output, no redo (owner, 30 Oct)", async () => {
    // The same night-edges photo baked whole at its own 3:2 shape (no matte), as Original does now,
    // alone (its own R, which Home shows whole: 1440 long) and as a slide covering a 4:5 card (1350
    // tall, so Home's cover draws it 1080 device px tall without enlarging).
    const file = photo(nightEdges);
    const alone = await mod.compressPhoto(file, null, 1.5, { black: false, fit: "contain" });
    expect(alone).toMatchObject({ path: "worker", width: 1440, height: 960 });
    const slide = await mod.compressPhoto(file, null, 0.8, { black: false, fit: "contain" });
    expect(slide).toMatchObject({ path: "worker", width: 2025, height: 1350 });
  });

  it("fails a frame the stage showed with light in it that comes out black on both canvases", async () => {
    env.wholeBlack = true;
    const file = photo(flat(LIGHT));
    await expect(mod.compressPhoto(file, null, 0.8, { black: false })).rejects.toMatchObject({
      name: "PhotoBlackError",
    });
  });

  it("leaves a worker that draws black for the session, and posts the software canvas's photo", async () => {
    env.gpuBlack = true;
    const file = photo(flat(LIGHT));
    const posted = await mod.compressPhoto(file, null, 0.8, { black: false });
    expect(posted).toMatchObject({ path: "main", width: 1152, height: 1440 });
    env.gpuBlack = false;
    expect((await mod.imageJob(previewJob(file))).path).toBe("main");
  });

  it("still posts what the creator saw black and posted anyway, without a second look", async () => {
    const file = photo(flat(DARK));
    const posted = await mod.compressPhoto(file, null, 0.8, { black: true });
    expect(posted.path).toBe("worker");
  });
});

describe("the black guard on a stage preview", () => {
  it("notes a photo black on both canvases, and keeps the worker", async () => {
    const file = photo(flat(DARK));
    expect((await mod.decodePreview(file, 300)).black).toBe(true);
    expect((await mod.imageJob(previewJob(file))).path).toBe("worker");
  });

  it("skips a GIF's first frame: a fade-in from black is no black photo", async () => {
    const file = photo(flat([0, 0, 0]));
    const gif = await mod.decodePreview(file, 300, 0, { gif: true });
    expect(gif.black).toBe(false);
    expect(env.guardReads).toHaveLength(0);
    expect((await mod.imageJob(previewJob(file))).path).toBe("worker");
  });

  it("reads the 16 × 16 averaged, not as single pixels (D4)", async () => {
    await mod.decodePreview(photo(flat(LIGHT)), 300);
    expect(env.guardReads.length).toBeGreaterThan(0);
    expect(env.guardReads.every((q) => q === "high")).toBe(true);
  });
});

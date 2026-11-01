// The composer shows what will be posted (owner, 30 Oct 2026: nothing is cut unless the creator
// chooses to crop): at Original a photo posts whole at its own shape, and the stage, the strip and
// the full preview draw it whole (on the black matte where the box is another shape; no soft fill,
// no canvas), a GIF of another shape too. Since 1 Nov 2026 ("B Instagram 4:5": Home's card fills
// and trims what is past 4:5 or 1.91:1) the stage, the full preview and the cover picker frame the
// part Home shows over the whole media, the rest dimmed (`HomeFrame`, frames.ts `homePartIn`). 4:5,
// 1:1 and a creator's crop still fill R; R is photo 1's shape within Home's 4:5 to 1.91:1, the Home
// card's shape and the Crop window.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createCopy, t } from "../../src/components/create/copy";
import { CoverPicker } from "../../src/components/create/CoverPicker";
import { FullPreview } from "../../src/components/create/FullPreview";
import { MediaStage, SlideImage } from "../../src/components/create/MediaStage";
import { SlideStrip } from "../../src/components/create/SlideStrip";
import type { Draft, PickedPhoto } from "../../src/components/create/types";
import { ME, draft, photo, video } from "./fixtures";

const noop = () => {};
/** The black mattes drawn (PhotoMatte); no soft-fill canvas is drawn any more. */
const mattes = (html: string) => (html.match(/data-photo-matte=""/g) ?? []).length;
const canvases = (html: string) => (html.match(/<canvas /g) ?? []).length;

const car32 = photo({ key: "car", width: 3000, height: 2000 });
const car169 = photo({ key: "c169", width: 1920, height: 1080 });
const phone = photo({ key: "phone", width: 1080, height: 1920 });
const carousel = draft({ media: [car32, car169, phone], aspect: "original" });

const slide = (p: PickedPhoto, d: Draft, ratio: number, box?: number, frame?: boolean) =>
  renderToStaticMarkup(createElement(SlideImage, { photo: p, draft: d, ratio, box, frame }));

/** The Home frame drawn (HomeFrame): its box in percent, and whether it is labelled. */
const homeFrames = (html: string) =>
  [
    ...html.matchAll(
      /data-home-frame="".*?<div class="absolute @container" style="left:([\d.]+)%;top:([\d.]+)%;width:([\d.]+)%;height:([\d.]+)%;box-shadow:[^"]*9999px[^"]*">(.*?)<\/div><\/div>/g,
    ),
  ].map((m) => ({
    at: [m[1], m[2], m[3], m[4]].map((n) => Math.round(Number(n) * 100) / 100),
    label: m[5].includes(t("frame.home")),
  }));
/** A number as frames.ts's percentages, rounded as `homeFrames` rounds them. */
const pc = (n: number) => Math.round(Number((n * 100).toFixed(4)) * 100) / 100;

describe("SlideImage: the stage's, the strip's and the preview's photo", () => {
  it("draws a photo of another shape whole in R on the black matte at Original", () => {
    // The owner's case: photo 2 (16:9) in photo 1's 3:2, photo 3 (9:16) in it too.
    const wide = slide(car169, carousel, 1.5);
    expect(mattes(wide)).toBe(1);
    expect(canvases(wide)).toBe(0);
    expect(wide).toContain("background-color:#000000");
    expect(wide).toContain("left:0%;top:7.8125%;width:100%;height:84.375%");
    const tall = slide(phone, carousel, 1.5);
    expect(mattes(tall)).toBe(1);
    expect(tall).toContain("left:31.25%;top:0%;width:37.5%;height:100%");
  });

  it("in an R box (the strip, the edit layer), a 9:16 or taller photo is whole on the matte; 4:5 fills", () => {
    // R is 4:5 for a 9:16 photo at Original; the photo posts whole at 9:16, so a 4:5 box shows it
    // whole with black beside it (the composer's tiles only: Home fills, the stage takes its shape).
    const single = slide(phone, draft({ media: [phone], aspect: "original" }), 0.8);
    expect(mattes(single)).toBe(1);
    expect(single).toMatch(/left:14\.84\d*%;top:0%;width:70\.31\d*%;height:100%/);
    const tallPhone = photo({ key: "t19", width: 1080, height: 2340 });
    const t19 = slide(tallPhone, draft({ media: [tallPhone], aspect: "original" }), 0.8);
    expect(mattes(t19)).toBe(1);
    expect(t19).toMatch(/left:21\.15\d*%;top:0%;width:57\.69\d*%;height:100%/);
    const p45 = photo({ key: "p45", width: 1080, height: 1350 });
    const fills = slide(p45, draft({ media: [p45], aspect: "original" }), 0.8);
    expect(mattes(fills)).toBe(0);
    expect(fills).toContain("left:0%;top:0%;width:100%;height:100%");
    const pano = photo({ key: "pano", width: 6000, height: 1500 });
    const p = slide(pano, draft({ media: [pano], aspect: "original" }), 1.91);
    expect(mattes(p)).toBe(1);
    expect(p).toContain("left:0%;top:26.125%;width:100%;height:47.75%");
  });

  it("photo 1 at its own shape fills R with no matte", () => {
    const html = slide(car32, carousel, 1.5);
    expect(mattes(html)).toBe(0);
    expect(html).toContain("left:0%;top:0%;width:100%;height:100%");
  });

  it("4:5, 1:1 and a creator's own crop fill R, as chosen", () => {
    expect(mattes(slide(phone, { ...carousel, aspect: "4:5" }, 0.8))).toBe(0);
    expect(mattes(slide(phone, { ...carousel, aspect: "1:1" }, 1))).toBe(0);
    const cropped = { ...carousel, crops: { phone: { x: 0, y: 660, w: 1080, h: 720 } } };
    expect(mattes(slide(phone, cropped, 1.5))).toBe(0);
  });

  it("a GIF of another shape is whole at any aspect, on the matte here: it posts as it is", () => {
    const gif = photo({ key: "gif", gif: true, mime: "image/gif", width: 500, height: 500 });
    const html = slide(gif, draft({ media: [car32, gif], aspect: "4:5" }), 0.8);
    // The GIF is never baked; the composer shows it whole on the same black the post sheet uses.
    expect(mattes(html)).toBe(1);
    expect(canvases(html)).toBe(0);
    expect(html).not.toMatch(/blur-/);
    expect(html).toMatch(/<img [^>]*style="left:0%;top:10%;width:100%;height:80%/);
    expect(html.match(/<img [^>]*object-cover/)).toBeNull();
  });
});

describe("the Home frame over the whole photo (owner, 1 Nov 2026, B Instagram 4:5)", () => {
  // [name, w, h]: photos Home trims to their 4:5 or 1.91 middle.
  const TRIMMED: Array<[string, number, number]> = [
    ["9:20", 1080, 2400],
    ["9:19.5", 900, 1950],
    ["9:16", 1080, 1920],
    ["3:4", 3024, 4032],
    ["2.39", 2390, 1000],
    ["4:1", 4000, 1000],
  ];
  const STAGE_MIN = 9 / 20;

  it.each(TRIMMED)(
    "a %s photo at Original: whole on its own stage, Home's part framed",
    (_, w, h) => {
      const p = photo({ key: "p", width: w, height: h });
      const d = draft({ media: [p], aspect: "original" });
      const raw = w / h;
      const R = Math.min(1.91, Math.max(0.8, raw));
      const box = Math.min(1.91, Math.max(STAGE_MIN, raw));
      const html = slide(p, d, R, box, true);
      // The photo fills its stage when the stage is its shape (no matte), whole all the same.
      expect(mattes(html)).toBe(Math.abs(box - raw) / raw > 0.01 ? 1 : 0);
      const frames = homeFrames(html);
      expect(frames).toHaveLength(1);
      // The frame is Home's shape (R) and as wide or as tall as the photo: its middle.
      const [x, y, fw, fh] = frames[0].at;
      expect(((fw / fh) * box) / R).toBeCloseTo(1, 2);
      expect(x + fw / 2).toBeCloseTo(50, 1);
      expect(y + fh / 2).toBeCloseTo(50, 1);
      // No crop is made: the photo is drawn whole, the file it posts is all of it.
      expect(html).toMatch(/<img [^>]*style="left:0%;top:0%;width:100%;height:100%/);
    },
  );

  it("the owner's cases: Kisha Dali's 9:19.5 and a 9:16 photo show their 4:5 middle, labelled", () => {
    const kisha = photo({ key: "k", width: 900, height: 1950 });
    const k = homeFrames(
      slide(kisha, draft({ media: [kisha], aspect: "original" }), 0.8, 900 / 1950, true),
    );
    const kh = 900 / 1950 / 0.8;
    expect(k).toEqual([{ at: [0, pc((1 - kh) / 2), 100, pc(kh)], label: true }]);
    const p916 = homeFrames(
      slide(phone, draft({ media: [phone], aspect: "original" }), 0.8, 9 / 16, true),
    );
    expect(p916).toEqual([{ at: [0, pc((1 - 0.703125) / 2), 100, pc(0.703125)], label: true }]);
    // A 3:4 photo loses 3 % top and bottom: framed, with no room for the label on its edge (the
    // note under the stage says it).
    const p34 = photo({ key: "q", width: 3024, height: 4032 });
    const q = homeFrames(slide(p34, draft({ media: [p34], aspect: "original" }), 0.8, 0.75, true));
    expect(q).toHaveLength(1);
    expect(q[0].label).toBe(false);
    expect(q[0].at[1]).toBeCloseTo(3.13, 1);
  });

  it("the label shows only on a frame at least 8rem wide (a 4:1 slide's 38 px middle has none)", () => {
    // The frame is a size container and the label appears from 8rem: in the harness, the 4:1 slide
    // of a 9:19.5 carousel framed 38 px wide in a 191 px stage had its 128 px label over the part.
    const kisha = photo({ key: "k", width: 900, height: 1950 });
    const html = slide(kisha, draft({ media: [kisha], aspect: "original" }), 0.8, 900 / 1950, true);
    expect(html).toContain('<div class="absolute @container" style="left:');
    const label = /<span class="([^"]*)">Home shows this part<\/span>/.exec(html);
    expect(label).not.toBeNull();
    expect(label![1].split(" ")).toEqual(expect.arrayContaining(["hidden", "@min-[8rem]:block"]));
  });

  it("nothing is framed when Home shows it all: in range, at 4:5 or 1:1, or cropped by the creator", () => {
    for (const [w, h] of [
      [1080, 1350],
      [1080, 1080],
      [3000, 2000],
      [1920, 1080],
      [1910, 1000],
    ]) {
      const p = photo({ key: "p", width: w, height: h });
      const html = slide(p, draft({ media: [p], aspect: "original" }), w / h, w / h, true);
      expect(homeFrames(html), `${w}x${h}`).toEqual([]);
      expect(mattes(html), `${w}x${h}`).toBe(0);
    }
    expect(homeFrames(slide(phone, { ...carousel, aspect: "4:5" }, 0.8, 0.8, true))).toEqual([]);
    const cropped = { ...carousel, crops: { phone: { x: 0, y: 285, w: 1080, h: 1350 } } };
    expect(homeFrames(slide(phone, cropped, 0.8, 0.8, true))).toEqual([]);
  });

  it("a carousel's slide of another shape: whole in photo 1's stage, its part in photo 1's card framed", () => {
    // Photo 1 is 3:2 (the stage and R); the 16:9 slide posts whole and Home shows its 3:2 middle.
    const html = slide(car169, carousel, 1.5, 1.5, true);
    expect(mattes(html)).toBe(1);
    const media = 1.5 / (16 / 9);
    expect(homeFrames(html)).toEqual([
      { at: [pc((1 - media) / 2), pc((1 - media) / 2), pc(media), pc(media)], label: false },
    ]);
    // The 9:16 slide: its 3:2 middle, a band across it.
    const tall = homeFrames(slide(phone, carousel, 1.5, 1.5, true));
    expect(tall).toHaveLength(1);
    expect(tall[0].at[2]).toBeCloseTo(37.5, 1);
  });

  it("frames nothing where the caller doesn't ask (the strip, the edit layer)", () => {
    expect(homeFrames(slide(phone, carousel, 1.5))).toEqual([]);
  });
});

describe("the surfaces that draw it", () => {
  it("the strip draws every thumbnail as it will post", () => {
    const html = renderToStaticMarkup(
      createElement(SlideStrip, {
        photos: carousel.media as PickedPhoto[],
        draft: carousel,
        ratio: 1.5,
        selected: 0,
        adding: false,
        lowTier: false,
        onSelect: noop,
        onRemove: noop,
        onMove: noop,
        onAdd: noop,
      }),
    );
    // Photos 2 and 3 whole on the matte; photo 1 fills its thumbnail.
    expect(mattes(html)).toBe(2);
    expect(canvases(html)).toBe(0);
  });

  it("the full preview shows each photo whole in the R box", () => {
    const html = renderToStaticMarkup(
      createElement(FullPreview, {
        open: true,
        draft: carousel,
        me: ME,
        slide: 0,
        video: null,
        lowTier: false,
        onClose: noop,
      }),
    );
    expect(mattes(html)).toBe(2);
    expect(canvases(html)).toBe(0);
  });

  const stage = (d: Draft) =>
    renderToStaticMarkup(
      createElement(MediaStage, {
        draft: d,
        readingFiles: null,
        empty: false,
        card: null,
        slide: 0,
        onSlide: noop,
        video: null,
        videoHere: true,
        canPlay: false,
        preparing: false,
        lowTier: false,
        boxRef: null,
        onOpen: noop,
        onPick: noop,
      }),
    );

  it("the stage shows a tall Home video whole, its 4:5 middle framed and labelled (owner, 1 Nov 2026)", () => {
    const html = stage(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] }));
    // The whole 9:16 clip on a 9:16 stage, the part Home shows outlined, the rest dimmed.
    expect(html).toContain("aspect-ratio:0.5625");
    expect(html).toContain("bg-black");
    expect(homeFrames(html)).toEqual([
      { at: [0, pc((1 - 0.703125) / 2), 100, pc(0.703125)], label: true },
    ]);
  });

  it("a Home video of every shape class: framed exactly when Home trims it", () => {
    for (const [w, h, trims] of [
      [1080, 2400, true],
      [900, 1950, true],
      [1080, 1920, true],
      [3024, 4032, true],
      [1080, 1350, false],
      [1080, 1080, false],
      [3000, 2000, false],
      [1920, 1080, false],
      [1910, 1000, false],
      [2390, 1000, true],
      [4000, 1000, true],
    ] as Array<[number, number, boolean]>) {
      const html = stage(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(homeFrames(html).length, `${w}x${h}`).toBe(trims ? 1 : 0);
    }
  });

  it("a reel (stored Video) is never framed: the Reels tab shows all of it", () => {
    const html = stage(draft({ kind: "Video", media: [video({ width: 1080, height: 1920 })] }));
    expect(homeFrames(html)).toEqual([]);
  });

  it("the stage shows a tall photo whole at its own shape, Home's middle framed", () => {
    const tallPhoto = photo({ key: "tall", width: 1080, height: 1920 });
    const html = stage(draft({ media: [tallPhoto], aspect: "original" }));
    expect(html).toContain("aspect-ratio:0.5625");
    expect(mattes(html)).toBe(0);
    expect(homeFrames(html)).toHaveLength(1);
    // The same photo at 4:5: cut to R, nothing to frame.
    const cut = stage(draft({ media: [tallPhoto], aspect: "4:5" }));
    expect(cut).toContain("aspect-ratio:0.8");
    expect(homeFrames(cut)).toEqual([]);
  });
});

describe("the full preview of a Home video (owner, 1 Nov 2026)", () => {
  const preview = (d: Draft) =>
    renderToStaticMarkup(
      createElement(FullPreview, {
        open: true,
        draft: d,
        me: ME,
        slide: 0,
        video: null,
        lowTier: false,
        onClose: noop,
      }),
    );

  it("a tall or wide one shows whole, Home's part framed and labelled, with no view switch", () => {
    for (const [w, h] of [
      [1080, 1920],
      [1080, 2400],
      [2390, 1000],
    ]) {
      const html = preview(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(html, `${w}x${h}`).not.toContain("Home view");
      expect(html, `${w}x${h}`).not.toContain("Full frame");
      // The area isn't measured in static markup, so the frame waits for its size.
      expect(homeFrames(html), `${w}x${h}`).toEqual([]);
    }
    const src = readSrc("src/components/create/FullPreview.tsx");
    expect(src).toContain("homePartIn(nativeRatio, clampHome(nativeRatio), area.w / area.h)");
    expect(src).toContain('{homePart && <HomeFrame at={homePart} label="inside" />}');
  });

  it("photos: each slide whole in the stage's box, Home's part framed", () => {
    const tallPhoto = photo({ key: "tall", width: 900, height: 1950 });
    const html = preview(draft({ media: [tallPhoto], aspect: "original" }));
    expect(homeFrames(html)).toHaveLength(1);
    expect(html).toMatch(/aspect-ratio:0\.46/);
  });

  it("the cover picker frames a tall Home video's part, not a reel's", () => {
    const cover = (d: Draft) =>
      renderToStaticMarkup(
        createElement(CoverPicker, {
          open: true,
          draft: d,
          video: null,
          coverUrl: null,
          strips: new Map(),
          lowTier: false,
          onTime: noop,
          onClose: noop,
        }),
      );
    const home = cover(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] }));
    expect(homeFrames(home)).toEqual([
      { at: [0, pc((1 - 0.703125) / 2), 100, pc(0.703125)], label: true },
    ]);
    expect(
      homeFrames(cover(draft({ kind: "Video", media: [video({ width: 1080, height: 1920 })] }))),
    ).toEqual([]);
    expect(
      homeFrames(cover(draft({ kind: "Reel", media: [video({ width: 1920, height: 1080 })] }))),
    ).toEqual([]);
  });

  it("the frame's words are one key in en and sw; #39's window and #40's whole notes stay gone", () => {
    expect(t("frame.home")).toBe("Home shows this part");
    expect(createCopy.sw!["frame.home"]).toBe("Home inaonyesha sehemu hii");
    for (const key of [
      "preview.homeWindow",
      "preview.homeView",
      "preview.fullFrame",
      "note.reelCrop",
      "note.videoWhole",
      "note.videoWholeWide",
      "note.photoWhole",
      "note.photoWholeWide",
    ]) {
      expect(key in createCopy.en, key).toBe(false);
    }
    for (const f of [
      "src/components/create/MediaStage.tsx",
      "src/components/create/CoverPicker.tsx",
      "src/components/create/FullPreview.tsx",
      "src/components/ContentCard.tsx",
      "src/lib/media/frames.ts",
    ]) {
      expect(readSrc(f), f).not.toMatch(
        /homeWindow|HomeWindow|preview\.homeView|preview\.fullFrame/,
      );
    }
  });
});

function readSrc(f: string): string {
  return readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
}

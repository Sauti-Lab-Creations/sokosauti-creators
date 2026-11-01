// The composer shows what will be posted (owner, 30 Oct 2026: nothing is cut unless the creator
// chooses to crop): at Original a photo of another shape is drawn whole in the R box on the black
// matte (owner, 1 Nov 2026: no soft fill, no canvas) on the stage, the strip and the full preview, a
// GIF of another shape too, and a Home video's stage and preview show all of it in its Home card,
// nothing outlined (owner, 1 Nov 2026, after #39 in production: Home cuts nothing). 4:5, 1:1 and a
// creator's crop still fill R; R is photo 1's shape within Home's 4:5 to 1.91:1.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { t } from "../../src/components/create/copy";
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

const slide = (p: PickedPhoto, d: Draft, ratio: number) =>
  renderToStaticMarkup(createElement(SlideImage, { photo: p, draft: d, ratio }));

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

  it("a single 9:16 or taller photo is whole in its 4:5 R on the matte; a 4:5 one fills it; a panorama too", () => {
    // Home's card is at most 4:5 (owner, 1 Nov 2026): a 9:16 photo at Original is baked whole into
    // a 4:5 file, black beside it.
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

  it("a GIF of another shape is whole at any aspect, on the matte: it posts as it is", () => {
    const gif = photo({ key: "gif", gif: true, mime: "image/gif", width: 500, height: 500 });
    const html = slide(gif, draft({ media: [car32, gif], aspect: "4:5" }), 0.8);
    // The GIF is never baked; the stage shows it on the same black Home and the post sheet use.
    expect(mattes(html)).toBe(1);
    expect(canvases(html)).toBe(0);
    expect(html).not.toMatch(/blur-/);
    expect(html).toMatch(/<img [^>]*style="left:0%;top:10%;width:100%;height:80%/);
    expect(html.match(/<img [^>]*object-cover/)).toBeNull();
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

  it("the stage shows a tall Home video whole in Home's 4:5 card, nothing outlined (owner, 1 Nov 2026)", () => {
    const reel = draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] });
    const html = renderToStaticMarkup(
      createElement(MediaStage, {
        draft: reel,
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
    // The stage is the Home card (4:5), the clip drawn whole in it on black: no window, no dimming.
    expect(html).toContain("aspect-ratio:0.8");
    expect(html).toContain("bg-black");
    expect(html).not.toContain("Home shows this part");
    expect(html).not.toContain("9999px");
  });

  it("a wide Home video's stage is its own 16:9, no window either", () => {
    const reel = draft({ kind: "Reel", media: [video({ width: 1920, height: 1080 })] });
    const html = renderToStaticMarkup(
      createElement(MediaStage, {
        draft: reel,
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
    expect(html).toMatch(/aspect-ratio:1\.777/);
    expect(html).not.toContain("Home shows this part");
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

  it("a tall one shows whole, with no Home view / Full frame switch and nothing outlined or dimmed", () => {
    for (const [w, h] of [
      [1080, 1920],
      [1080, 2400],
      [2390, 1000],
    ]) {
      const html = preview(draft({ kind: "Reel", media: [video({ width: w, height: h })] }));
      expect(html, `${w}x${h}`).not.toContain("Home view");
      expect(html, `${w}x${h}`).not.toContain("Full frame");
      expect(html, `${w}x${h}`).not.toContain("Home shows this part");
      expect(html, `${w}x${h}`).not.toContain("9999px");
    }
  });

  it("the window's words are gone from the copy, and nothing in the app draws one", async () => {
    const { createCopy } = await import("../../src/components/create/copy");
    for (const key of [
      "preview.homeWindow",
      "preview.homeView",
      "preview.fullFrame",
      "note.reelCrop",
    ]) {
      expect(key in createCopy.en, key).toBe(false);
    }
    const { readFileSync } = await import("node:fs");
    for (const f of [
      "src/components/create/MediaStage.tsx",
      "src/components/create/CoverPicker.tsx",
      "src/components/create/FullPreview.tsx",
      "src/components/ContentCard.tsx",
      "src/lib/media/frames.ts",
    ]) {
      const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
      expect(src, f).not.toMatch(/homeWindow|HomeWindow|preview\.homeView|preview\.fullFrame/);
    }
  });
});

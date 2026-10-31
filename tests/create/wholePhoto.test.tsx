// The composer shows what will be posted (owner, 30 Oct 2026: nothing is cut unless the creator
// chooses to crop): at Original a photo of another shape is drawn whole in the R box over its soft
// fill (a <canvas>) on the stage, the strip and the full preview, a GIF of another shape too, and a
// Reel's stage shows all of it with the part Home shows outlined. 4:5, 1:1 and a creator's crop
// still fill R.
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
const canvases = (html: string) => (html.match(/<canvas /g) ?? []).length;

const car32 = photo({ key: "car", width: 3000, height: 2000 });
const car169 = photo({ key: "c169", width: 1920, height: 1080 });
const phone = photo({ key: "phone", width: 1080, height: 1920 });
const carousel = draft({ media: [car32, car169, phone], aspect: "original" });

const slide = (p: PickedPhoto, d: Draft, ratio: number) =>
  renderToStaticMarkup(createElement(SlideImage, { photo: p, draft: d, ratio }));

describe("SlideImage: the stage's, the strip's and the preview's photo", () => {
  it("draws a photo of another shape whole in R over the fill at Original", () => {
    // The owner's case: photo 2 (16:9) in photo 1's 3:2, photo 3 (9:16) in it too.
    const wide = slide(car169, carousel, 1.5);
    expect(canvases(wide)).toBe(1);
    expect(wide).toContain("left:0%;top:7.8125%;width:100%;height:84.375%");
    const tall = slide(phone, carousel, 1.5);
    expect(canvases(tall)).toBe(1);
    expect(tall).toContain("left:31.25%;top:0%;width:37.5%;height:100%");
  });

  it("a single 9:16 phone photo and a panorama are whole inside their clamped R", () => {
    const single = slide(phone, draft({ media: [phone], aspect: "original" }), 0.8);
    expect(canvases(single)).toBe(1);
    expect(single).toContain("left:14.8438%;top:0%;width:70.3125%;height:100%");
    const pano = photo({ key: "pano", width: 6000, height: 1500 });
    const p = slide(pano, draft({ media: [pano], aspect: "original" }), 1.91);
    expect(canvases(p)).toBe(1);
    expect(p).toContain("left:0%;top:26.125%;width:100%;height:47.75%");
  });

  it("photo 1 at its own shape fills R with no fill", () => {
    const html = slide(car32, carousel, 1.5);
    expect(canvases(html)).toBe(0);
    expect(html).toContain("left:0%;top:0%;width:100%;height:100%");
  });

  it("4:5, 1:1 and a creator's own crop fill R, as chosen", () => {
    expect(canvases(slide(phone, { ...carousel, aspect: "4:5" }, 0.8))).toBe(0);
    expect(canvases(slide(phone, { ...carousel, aspect: "1:1" }, 1))).toBe(0);
    const cropped = { ...carousel, crops: { phone: { x: 0, y: 660, w: 1080, h: 720 } } };
    expect(canvases(slide(phone, cropped, 1.5))).toBe(0);
  });

  it("a GIF of another shape is whole at any aspect, over the viewers' fill: it posts as it is", () => {
    const gif = photo({ key: "gif", gif: true, mime: "image/gif", width: 500, height: 500 });
    const html = slide(gif, draft({ media: [car32, gif], aspect: "4:5" }), 0.8);
    // The GIF is never baked, so its fill is PhotoFill's (a blurred small copy), not the bake's,
    // and the stage shows what Home and the post sheet show.
    expect(canvases(html)).toBe(1);
    expect(html).toMatch(/<canvas [^>]*blur-2xl brightness-\[0\.7\]/);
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
    // Photos 2 and 3 whole over their fill; photo 1 fills its thumbnail.
    expect(canvases(html)).toBe(2);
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
    expect(canvases(html)).toBe(2);
  });

  it("the stage shows a tall Reel whole, with the part Home shows outlined", () => {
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
    // The stage is the Reel's own 9:16, not Home's 4:5 middle of it.
    expect(html).toContain("aspect-ratio:0.5625");
    expect(html).toContain(t("preview.homeWindow"));
    // The window: the full width, the middle 70.3 % of the height.
    expect(html).toMatch(/left:0%;top:14\.84\d*%;width:100%;height:70\.31\d*%/);
  });

  it("a Reel Home shows whole has no window", () => {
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
    expect(html).not.toContain(t("preview.homeWindow"));
  });
});

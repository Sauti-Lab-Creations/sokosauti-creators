// The notes under the stage (spec S5 item 4; create-v3 1.4 item 11): each shows exactly when the
// draft calls for it, in the frame each kind gets.
import { describe, expect, it } from "vitest";
import { createCopy, t } from "../../src/components/create/copy";
import { stageNotes } from "../../src/lib/create/validatePicked";
import { draft, photo, video } from "./fixtures";

describe("video notes", () => {
  it("a Home video taller than 4:5 says Home shows all of it, with black bars beside it, and Full", () => {
    for (const [w, h] of [
      [1080, 1920],
      [1080, 2400],
      [3024, 4032],
    ]) {
      const tall = draft({ kind: "Reel", media: [video({ width: w, height: h })] });
      expect(stageNotes(tall), `${w}x${h}`).toEqual([t("note.videoWhole")]);
    }
    expect(t("note.videoWhole")).toBe(
      "Home shows all of your video, with black bars beside it. People can tap Full to watch it bigger.",
    );
    // No 4:5 window, no "middle" any more (owner, 1 Nov 2026: nothing is cut on Home).
    expect("note.reelCrop" in createCopy.en).toBe(false);
    expect(t("note.videoWhole")).not.toMatch(/middle|4:5|\bcut\b|crop/i);
  });

  it("a Home video wider than 1.91:1 says the bars are above and below it", () => {
    const wide = draft({ kind: "Reel", media: [video({ width: 2390, height: 1000 })] });
    expect(stageNotes(wide)).toEqual([t("note.videoWholeWide")]);
    expect(t("note.videoWholeWide")).toBe(
      "Home shows all of your video, with black bars above and below it. People can tap Full to watch it bigger.",
    );
  });

  it("a Home video whose shape is its card's (4:5 to 1.91:1), or of unknown size, has no note", () => {
    for (const [w, h] of [
      [1080, 1350],
      [1080, 1080],
      [1920, 1080],
      [1910, 1000],
      [0, 0],
    ]) {
      expect(stageNotes(draft({ kind: "Reel", media: [video({ width: w, height: h })] }))).toEqual(
        [],
      );
    }
  });

  it("a Reel (stored Video) of 1:1 or wider says Reels shows it across the width, caption under it", () => {
    for (const [w, h] of [
      [1080, 1080],
      [1920, 1080],
    ]) {
      expect(
        stageNotes(draft({ kind: "Video", media: [video({ width: w, height: h, duration: 40 })] })),
      ).toEqual([t("note.videoLandscape")]);
    }
    expect(
      stageNotes(
        draft({ kind: "Video", media: [video({ width: 1080, height: 1920, duration: 40 })] }),
      ),
    ).toEqual([]);
  });

  it("no length note: a long video is a Video or a Reel like any other (no 90 s cap)", () => {
    const longReel = draft({
      kind: "Video",
      media: [video({ width: 1920, height: 1080, duration: 134 })],
    });
    expect(stageNotes(longReel)).toEqual([t("note.videoLandscape")]);
    const longHome = draft({
      kind: "Reel",
      media: [video({ width: 1920, height: 1080, duration: 3600 })],
    });
    expect(stageNotes(longHome)).toEqual([]);
    expect("note.overReel" in createCopy.en).toBe(false);
  });
});

describe("photo notes", () => {
  const p45 = photo({ width: 1080, height: 1350 });
  const p32 = photo({ width: 3000, height: 2000 });
  const p916 = photo({ width: 1080, height: 1920 });

  it("a carousel at Original whose photos differ from photo 1's shape says they show whole, with R", () => {
    const d = draft({ media: [p45, p32], aspect: "original" });
    expect(stageNotes(d)).toEqual([t("note.carouselShape", { ratio: "4:5" })]);
    const wide = draft({ media: [p32, p916], aspect: "original" });
    expect(stageNotes(wide)).toEqual([t("note.carouselShape", { ratio: "3:2" })]);
    // The note says nothing is cut, and is true: the owner's rule of 30 Oct.
    expect(t("note.carouselShape", { ratio: "3:2" })).toContain("show whole");
    expect(t("note.carouselShape", { ratio: "3:2" })).not.toMatch(/\bcut\b|outside/);
  });

  it("no carousel note once the creator has cropped every photo of another shape", () => {
    const tall = photo({ key: "t", width: 1080, height: 1920 });
    const d = draft({
      media: [p32, tall],
      aspect: "original",
      crops: { t: { x: 0, y: 660, w: 1080, h: 720 } },
    });
    expect(stageNotes(d)).toEqual([]);
  });

  it("no carousel note when every photo has photo 1's shape, or at 4:5 and 1:1", () => {
    expect(
      stageNotes(draft({ media: [p45, photo({ width: 800, height: 1000 })], aspect: "original" })),
    ).toEqual([]);
    expect(stageNotes(draft({ media: [p45, p32], aspect: "4:5" }))).toEqual([]);
    expect(stageNotes(draft({ media: [p45, p32], aspect: "1:1" }))).toEqual([]);
  });

  it("a 9:16 or 3:4 photo at Original shows whole in Home's 4:5 card, with bars; 4:5 fills it", () => {
    expect(stageNotes(draft({ media: [p916], aspect: "original" }))).toEqual([
      t("note.photoWhole"),
    ]);
    expect(
      stageNotes(draft({ media: [photo({ width: 3024, height: 4032 })], aspect: "original" })),
    ).toEqual([t("note.photoWhole")]);
    expect(stageNotes(draft({ media: [p916], aspect: "4:5" }))).toEqual([]);
    expect(stageNotes(draft({ media: [p45], aspect: "original" }))).toEqual([]);
  });

  it("a panorama at Original says its bars are above and below it", () => {
    expect(
      stageNotes(draft({ media: [photo({ width: 6000, height: 1500 })], aspect: "original" })),
    ).toEqual([t("note.photoWholeWide")]);
    expect(t("note.photoWholeWide")).toBe(
      "Home shows all of this photo, with black bars above and below it. Tap Crop to fill the frame.",
    );
  });

  it("a photo taller than 4:5 at Original says Home shows all of it, with black bars; cut once cropped", () => {
    const phone = photo({ width: 1080, height: 2340 });
    expect(stageNotes(draft({ media: [phone], aspect: "original" }))).toEqual([
      t("note.photoWhole"),
    ]);
    expect(t("note.photoWhole")).toBe(
      "Home shows all of this photo, with black bars beside it. Tap Crop to fill the frame.",
    );
    const cropped = draft({
      media: [phone],
      aspect: "original",
      crops: { [phone.key]: { x: 0, y: 210, w: 1080, h: 1920 } },
    });
    expect(stageNotes(cropped)).toEqual([t("note.photoCut")]);
  });

  it("a crop of the creator's that cuts a photo at Original says so and names Reset", () => {
    // Choosing Original drops the crops (the machine), so the only crop here is one made in Crop
    // at Original: a window smaller than the photo.
    const cut = draft({
      media: [p32],
      aspect: "original",
      crops: { [p32.key]: { x: 300, y: 200, w: 2400, h: 1600 } },
    });
    expect(stageNotes(cut)).toEqual([t("note.photoCut")]);
    expect(t("note.photoCut")).toContain("Reset");
    // The reviewer's path on a carousel: photo 2 cut by its own crop at Original.
    const two = draft({
      media: [p32, photo({ key: "wide", width: 3200, height: 1800 })],
      aspect: "original",
      crops: { wide: { x: 350, y: 0, w: 2700, h: 1800 } },
    });
    expect(stageNotes(two, 1)).toEqual([t("note.photoCut")]);
    expect(stageNotes(two, 0)).toEqual([]);
    // A crop that is the whole photo cuts nothing; at 4:5 and 1:1 the menu already says "crops".
    const whole = draft({
      media: [p32],
      aspect: "original",
      crops: { [p32.key]: { x: 0, y: 0, w: 3000, h: 2000 } },
    });
    expect(stageNotes(whole)).toEqual([]);
    expect(stageNotes({ ...cut, aspect: "4:5" })).toEqual([]);
    expect(stageNotes({ ...cut, aspect: "1:1" })).toEqual([]);
    // The menu's Original line admits the one cut it allows.
    expect(t("aspect.orig.sub")).toBe("Keeps the whole photo, unless you crop it");
    expect(t("aspect.orig.subCarousel", { ratio: "3:2" })).toContain("unless you crop it");
  });

  it("a GIF in a carousel of another shape says it shows whole; alone it posts as it is", () => {
    const gif = photo({ gif: true, mime: "image/gif", width: 500, height: 500 });
    const d = draft({ media: [p45, gif], aspect: "4:5" });
    expect(stageNotes(d, 1)).toEqual([t("note.gifShape", { i: 2 })]);
    expect(stageNotes(draft({ media: [gif], aspect: "4:5" }))).toEqual([t("note.gif")]);
  });

  it("a photo that still looks black says so", () => {
    const black = photo({ black: true });
    expect(stageNotes(draft({ media: [black] }))).toEqual([t("note.photoBlack")]);
    expect(stageNotes(draft({ media: [p45, black] }), 1)).toEqual([t("note.photoBlack")]);
    expect(stageNotes(draft({ media: [p45, black] }), 0)).toEqual([]);
  });
});

// The notes under the stage (spec S5 item 4; create-v3 1.4 item 11): each shows exactly when the
// draft calls for it, in the frame each kind gets.
import { describe, expect, it } from "vitest";
import { createCopy, t } from "../../src/components/create/copy";
import { stageNotes } from "../../src/lib/create/validatePicked";
import { draft, photo, video } from "./fixtures";

describe("video notes", () => {
  it("a tall Reel says Home shows its middle at 4:5", () => {
    const tall = draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] });
    expect(stageNotes(tall)).toEqual([t("note.reelCrop")]);
    expect(t("note.reelCrop")).toBe(
      "Home shows the middle of your video at 4:5. People can tap Full to see all of it.",
    );
  });

  it("a Reel Home shows whole, or one it cuts at the sides, has no 4:5 note", () => {
    for (const [w, h] of [
      [1080, 1350],
      [1920, 1080],
      [2390, 1000],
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

  it("a 9:16 photo at Original fills Home's card: no note (owner, 1 Nov 2026)", () => {
    expect(stageNotes(draft({ media: [p916], aspect: "original" }))).toEqual([]);
    expect(stageNotes(draft({ media: [p916], aspect: "4:5" }))).toEqual([]);
  });

  it("a photo taller than 9:16 at Original says Home shows all of it, with black bars; cut once cropped", () => {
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

// The notes under the stage (spec S5 item 4; create-v3 1.4 item 11): each shows exactly when the
// draft calls for it, in the frame each kind gets.
import { describe, expect, it } from "vitest";
import { t } from "../../src/components/create/copy";
import { stageNotes } from "../../src/lib/create/validatePicked";
import { draft, photo, video } from "./fixtures";

describe("video notes", () => {
  it("a tall Reel says Home shows its middle at 4:5", () => {
    const tall = draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] });
    expect(stageNotes(tall)).toEqual([t("note.reelCrop")]);
    expect(t("note.reelCrop")).toBe(
      "Home shows the middle of your reel at 4:5. People can tap Full to see all of it.",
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

  it("a Video of 1:1 or wider says Videos fills the width with the caption below", () => {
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

  it("a long Video keeps the over-90 s note first", () => {
    const long = draft({
      kind: "Video",
      media: [video({ width: 1920, height: 1080, duration: 134 })],
    });
    expect(stageNotes(long)).toEqual([t("note.overReel"), t("note.videoLandscape")]);
  });
});

describe("photo notes", () => {
  const p45 = photo({ width: 1080, height: 1350 });
  const p32 = photo({ width: 3000, height: 2000 });
  const p916 = photo({ width: 1080, height: 1920 });

  it("a carousel at Original whose photos differ from photo 1's shape says so, with R", () => {
    const d = draft({ media: [p45, p32], aspect: "original" });
    expect(stageNotes(d)).toEqual([t("note.carouselShape", { ratio: "4:5" })]);
    const wide = draft({ media: [p32, p916], aspect: "original" });
    expect(stageNotes(wide)).toEqual([t("note.carouselShape", { ratio: "3:2" })]);
  });

  it("no carousel note when every photo has photo 1's shape, or at 4:5 and 1:1", () => {
    expect(
      stageNotes(draft({ media: [p45, photo({ width: 800, height: 1000 })], aspect: "original" })),
    ).toEqual([]);
    expect(stageNotes(draft({ media: [p45, p32], aspect: "4:5" }))).toEqual([]);
    expect(stageNotes(draft({ media: [p45, p32], aspect: "1:1" }))).toEqual([]);
  });

  it("a 9:16 photo at Original says part of it is outside the frame", () => {
    expect(stageNotes(draft({ media: [p916], aspect: "original" }))).toEqual([t("note.photoCrop")]);
    expect(stageNotes(draft({ media: [p916], aspect: "4:5" }))).toEqual([]);
  });

  it("a GIF in a carousel of another shape says Home shows its middle; alone it posts as it is", () => {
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

// The notes under the stage (spec S5 item 4; create-v3 1.4 item 11): each shows exactly when the
// draft calls for it, in the frame each kind gets. Since 1 Nov 2026 ("B Instagram 4:5") Home's card
// trims what is past 4:5 or 1.91:1 and the stage frames the part it shows: the note says so, and
// points to Crop for photos.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createCopy, t } from "../../src/components/create/copy";
import { stageNotes } from "../../src/lib/create/validatePicked";
import { draft, photo, video } from "./fixtures";

describe("video notes", () => {
  it("a Home video taller than 4:5 or wider than 1.91:1 says Home shows this part, and Full shows all", () => {
    for (const [w, h] of [
      [1080, 1920],
      [1080, 2400],
      [3024, 4032],
      [2390, 1000],
      [4000, 1000],
    ]) {
      const trimmed = draft({ kind: "Reel", media: [video({ width: w, height: h })] });
      expect(stageNotes(trimmed), `${w}x${h}`).toEqual([t("note.videoPart")]);
    }
    expect(t("note.videoPart")).toBe(
      "Home shows this part of your video. Tap Full on the post to see all of it.",
    );
    expect(createCopy.sw!["note.videoPart"]).toBe(
      "Home inaonyesha sehemu hii ya video yako. Gusa Full kwenye chapisho kuiona yote.",
    );
  });

  it("#40's notes that promised the whole video or photo on Home are gone, in both languages", () => {
    for (const key of [
      "note.videoWhole",
      "note.videoWholeWide",
      "note.photoWhole",
      "note.photoWholeWide",
      "note.reelCrop",
    ]) {
      expect(key in createCopy.en, key).toBe(false);
      expect(key in createCopy.sw!, key).toBe(false);
    }
    // No note says Home has black bars any more.
    const all = [...Object.values(createCopy.en), ...Object.values(createCopy.sw!)];
    expect(all.filter((text) => /black bars|mistari myeusi/i.test(text!))).toEqual([]);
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

  it("a Reel (stored Video) of 1:1 or wider says Reels shows it whole, across the width", () => {
    // One layout for every reel (reels-fix 6): nothing goes under a wide reel any more.
    expect(createCopy.en["note.videoLandscape"]).toBe(
      "Reels shows a wide reel whole, across the width of the screen.",
    );
    expect(createCopy.sw!["note.videoLandscape"]).toBe(
      "Reels inaonyesha reel pana yote, kwa upana wote wa skrini.",
    );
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

  it("a carousel at Original whose photos differ from photo 1's shape says Home shows each in it", () => {
    const d = draft({ media: [p45, p32], aspect: "original" });
    expect(stageNotes(d)).toEqual([t("note.carouselShape", { ratio: "4:5" })]);
    const wide = draft({ media: [p32, p916], aspect: "original" });
    expect(stageNotes(wide)).toEqual([t("note.carouselShape", { ratio: "3:2" })]);
    expect(t("note.carouselShape", { ratio: "3:2" })).toBe(
      "Home shows each photo in photo 1's shape (3:2), the part in the frame. Tap the post to see all of it. Crop keeps only the part you choose.",
    );
    // Kisha Dali's 9:19.5 carousel: photo 1 posts whole, Home shows its 4:5 middle.
    const tall = photo({ width: 900, height: 1950 });
    const kisha = draft({
      media: [tall, photo({ key: "b", width: 900, height: 1950 })],
      aspect: "original",
    });
    expect(stageNotes(kisha)).toEqual([t("note.carouselShape", { ratio: "4:5" })]);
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

  it("a 9:16, 3:4, 9:19.5 or panorama photo at Original says Home shows this part; 4:5 fills", () => {
    for (const [w, h] of [
      [1080, 1920],
      [3024, 4032],
      [900, 1950],
      [6000, 1500],
    ]) {
      expect(
        stageNotes(draft({ media: [photo({ width: w, height: h })], aspect: "original" })),
        `${w}x${h}`,
      ).toEqual([t("note.photoPart")]);
    }
    expect(stageNotes(draft({ media: [p916], aspect: "4:5" }))).toEqual([]);
    expect(stageNotes(draft({ media: [p45], aspect: "original" }))).toEqual([]);
    expect(stageNotes(draft({ media: [p32], aspect: "original" }))).toEqual([]);
    // The owner's words for it, and the way to choose the part: Crop, which cuts the post itself
    // (no focal point is stored), so the note says the post then keeps only that part.
    expect(t("note.photoPart")).toBe(
      "Home shows this part. Tap the post to see all of it. Tap Crop to choose the part; the post keeps only that part.",
    );
    expect(createCopy.sw!["note.photoPart"]).toBe(
      "Home inaonyesha sehemu hii. Gusa chapisho kuiona yote. Gusa Crop kuchagua sehemu; chapisho kinabaki na sehemu hiyo tu.",
    );
    // The Crop tool's own line says its window is Home's frame and that moving it crops the post;
    // once cropped, it says the post keeps only the frame's part.
    expect(t("crop.whole")).toBe(
      "Not cropped: Home shows this frame. Drag or pinch to crop, and the post keeps only that part.",
    );
    expect(t("crop.cut")).toBe("Cropped: the post keeps only the part in the frame.");
    for (const key of ["crop.whole", "crop.cut", "note.photoCut", "note.carouselShape"] as const) {
      // Nothing says the whole photo still posts after a crop.
      expect(t(key, { ratio: "4:5" })).not.toMatch(/whole photo posts|choose the part\.$/);
      expect(createCopy.sw![key], key).toBeTruthy();
    }
  });

  it("a photo taller than 4:5 at Original says Home shows this part; cut once cropped", () => {
    const phone = photo({ width: 1080, height: 2340 });
    expect(stageNotes(draft({ media: [phone], aspect: "original" }))).toEqual([
      t("note.photoPart"),
    ]);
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
    // Home shows all of a crop; what the crop loses is the rest of the photo, in the post.
    expect(t("note.photoCut")).toBe(
      "You cropped this photo: the post keeps only this part. Tap Reset in Crop to post all of it.",
    );
    expect(t("note.photoCut")).not.toContain("Home shows part");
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

  it("a GIF in a carousel of another shape says Home shows its middle; alone it posts as it is", () => {
    const gif = photo({ gif: true, mime: "image/gif", width: 500, height: 500 });
    const d = draft({ media: [p45, gif], aspect: "4:5" });
    expect(stageNotes(d, 1)).toEqual([t("note.gifShape", { i: 2 })]);
    expect(stageNotes(draft({ media: [gif], aspect: "4:5" }))).toEqual([t("note.gif")]);
  });

  it("a GIF alone past 4:5 to 1.91:1 says Home shows this part (no Crop: it posts as it is)", () => {
    for (const [w, h] of [
      [480, 960],
      [270, 600],
      [1200, 300],
    ]) {
      const gif = photo({ gif: true, mime: "image/gif", width: w, height: h });
      for (const aspect of ["original", "4:5", "1:1"] as const) {
        expect(stageNotes(draft({ media: [gif], aspect })), `${w}x${h} ${aspect}`).toEqual([
          t("note.gifPart"),
        ]);
      }
    }
    // Inside the range it fills its card exactly: no part to name.
    for (const [w, h] of [
      [400, 500],
      [640, 360],
    ]) {
      const gif = photo({ gif: true, mime: "image/gif", width: w, height: h });
      expect(stageNotes(draft({ media: [gif], aspect: "original" })), `${w}x${h}`).toEqual([
        t("note.gif"),
      ]);
    }
    expect(t("note.gifPart")).toBe(
      "GIFs post as they are. Home shows this part. Tap the post to see all of it.",
    );
    expect(t("note.gifPart")).not.toContain("Crop");
    expect(createCopy.sw!["note.gifPart"]).toBe(
      "GIF huchapishwa kama zilivyo. Home inaonyesha sehemu hii. Gusa chapisho kuiona yote.",
    );
  });

  it("shows a note in full up to three lines: the carousel note's Crop line isn't cut at 360 px", () => {
    const src = readFileSync(
      new URL("../../src/components/create/Composer.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain('<span className="line-clamp-3">{note}</span>');
    expect(src).not.toContain('<span className="line-clamp-2">{note}</span>');
    // The longest of Home's notes, about three lines of 48 characters at 360 px.
    expect(t("note.carouselShape", { ratio: "1.91:1" }).length).toBeLessThanOrEqual(3 * 48);
  });

  it("a photo that still looks black says so", () => {
    const black = photo({ black: true });
    expect(stageNotes(draft({ media: [black] }))).toEqual([t("note.photoBlack")]);
    expect(stageNotes(draft({ media: [p45, black] }), 1)).toEqual([t("note.photoBlack")]);
    expect(stageNotes(draft({ media: [p45, black] }), 0)).toEqual([]);
  });
});

// Type inference (spec 4.2; reels-rename 3.1 and 4): a picked video opens as a Video on Home (stored
// Reel) at any length, 1 to 10 images are a Photo, and the type menu's options and guards follow the
// same rules. There is no 90-second cap (owner, 1 Nov 2026).
import { describe, expect, it } from "vitest";
import * as inferType from "../../src/lib/create/inferType";
import {
  MAX_PHOTOS,
  MIN_VIDEO_SECONDS,
  canSwitchTo,
  inferKind,
  typeMenuOffered,
  typeOptions,
  videoKind,
} from "../../src/lib/create/inferType";
import { validatePicked } from "../../src/lib/create/validatePicked";
import { okPhoto, okVideo } from "./fixtures";

describe("a video opens as a Video on Home, at any length (rule 3)", () => {
  it("whatever its length, unknown included, a video is stored Reel", () => {
    for (const d of [1, 12, 90, 90.1, 134, 600, 3600, null]) expect(videoKind(d)).toBe("Reel");
    expect(MIN_VIDEO_SECONDS).toBe(1);
  });

  it("the 90-second cap is gone from the module", () => {
    expect("REEL_MAX_SECONDS" in inferType).toBe(false);
    expect("reelAllowed" in inferType).toBe(false);
  });

  it("a landscape 30 s clip and a 2:14 clip both open as a Video (stored Reel)", () => {
    for (const duration of [30, 134]) {
      const out = validatePicked([okVideo({ width: 1920, height: 1080, duration })], {
        intent: "upload",
        collab: null,
      });
      expect(out).toMatchObject({ status: "ok", kind: "Reel" });
    }
  });

  it("the menu offers Video then Reel, both enabled, at any length", () => {
    for (const duration of [null, 30, 134, 3600]) {
      const shape = { media: "video" as const, duration, collab: null };
      expect(typeOptions(shape)).toEqual([
        { kind: "Reel", enabled: true },
        { kind: "Video", enabled: true },
      ]);
      expect(canSwitchTo("Reel", shape)).toBe(true);
      expect(canSwitchTo("Video", shape)).toBe(true);
    }
  });

  it("inferKind: any video is a Video on Home (stored Reel), else Photo", () => {
    expect(inferKind({ videos: 1, duration: 12 })).toBe("Reel");
    expect(inferKind({ videos: 1, duration: 300 })).toBe("Reel");
    expect(inferKind({ videos: 1, duration: null })).toBe("Reel");
    expect(inferKind({ videos: 0, duration: null })).toBe("Photo");
  });
});

describe("photos (rule 4) and the picks around them", () => {
  it("1 to 10 images are a Photo; more keep the first 10 with a note", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => okPhoto({ key: `k${i}` }));
    const out = validatePicked(twelve, { intent: "upload", collab: null });
    expect(MAX_PHOTOS).toBe(10);
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.kind).toBe("Photo");
    expect(out.media.map((m) => m.key)).toEqual(Array.from({ length: 10 }, (_, i) => `k${i}`));
    expect(out.notes).toEqual([{ key: "note.max10" }]);
  });

  it("appending keeps the carousel at 10 in all", () => {
    const out = validatePicked([okPhoto(), okPhoto(), okPhoto()], {
      intent: "append",
      collab: null,
      existingPhotos: 8,
    });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.media).toHaveLength(2);
    expect(out.notes).toEqual([{ key: "note.max10" }]);
  });

  it("two videos keep the first, with a note", () => {
    const out = validatePicked([okVideo({ key: "a" }), okVideo({ key: "b" })], {
      intent: "upload",
      collab: null,
    });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.media.map((m) => m.key)).toEqual(["a"]);
    expect(out.notes).toEqual([{ key: "note.oneVideo" }]);
  });

  it("photos and a video together go to the mixed dialog (rule 2)", () => {
    const out = validatePicked([okPhoto(), okVideo()], { intent: "upload", collab: null });
    expect(out.status).toBe("mixed");
  });

  it("Record follows the video rule and Take photo the photo rule (rules 5 and 6)", () => {
    expect(
      validatePicked([okVideo({ duration: 20 })], { intent: "record", collab: null }),
    ).toMatchObject({ status: "ok", kind: "Reel" });
    expect(validatePicked([okPhoto()], { intent: "photo", collab: null })).toMatchObject({
      status: "ok",
      kind: "Photo",
    });
  });

  it("the caption contest is not built: no option, no kind", () => {
    const kinds = typeOptions({ media: "photos", duration: null, collab: null }).map((o) => o.kind);
    expect(kinds).toEqual(["Photo"]);
  });

  it("the type menu is offered for a video and one photo, not for a carousel", () => {
    const base = { duration: null, collab: null };
    expect(typeMenuOffered({ ...base, media: "video", photos: 0 })).toBe(true);
    expect(typeMenuOffered({ ...base, media: "photos", photos: 1 })).toBe(true);
    expect(typeMenuOffered({ ...base, media: "photos", photos: 4 })).toBe(false);
  });
});

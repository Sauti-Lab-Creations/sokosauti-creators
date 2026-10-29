// Type inference (spec 4.2): duration alone decides Reel or Video, 1 to 10 images are a Photo, and
// the type menu's options and guards follow the same rules.
import { describe, expect, it } from "vitest";
import {
  MAX_PHOTOS,
  REEL_MAX_SECONDS,
  canSwitchTo,
  inferKind,
  reelAllowed,
  typeMenuOffered,
  typeOptions,
  videoKind,
} from "../../src/lib/create/inferType";
import { validatePicked } from "../../src/lib/create/validatePicked";
import { okPhoto, okVideo } from "./fixtures";

describe("duration decides Reel or Video (rule 3)", () => {
  it("90.0 s is a Reel and 90.1 s a Video", () => {
    expect(REEL_MAX_SECONDS).toBe(90);
    expect(videoKind(90)).toBe("Reel");
    expect(videoKind(90.1)).toBe("Video");
  });

  it("a landscape 30 s clip is a Reel: orientation never matters", () => {
    const out = validatePicked([okVideo({ width: 1920, height: 1080, duration: 30 })], {
      intent: "upload",
      collab: null,
    });
    expect(out).toMatchObject({ status: "ok", kind: "Reel" });
  });

  it("an unknown duration is a Video, with Reel still offered and allowed", () => {
    expect(videoKind(null)).toBe("Video");
    expect(reelAllowed(null)).toBe(true);
    const shape = { media: "video" as const, duration: null, collab: null };
    expect(typeOptions(shape)).toEqual([
      { kind: "Reel", enabled: true },
      { kind: "Video", enabled: true },
    ]);
    expect(canSwitchTo("Reel", shape)).toBe(true);
  });

  it("over 90 s the Reel option is greyed with its reason, and the switch is refused", () => {
    const shape = { media: "video" as const, duration: 134, collab: null };
    expect(typeOptions(shape)).toEqual([
      { kind: "Reel", enabled: false, disabledReason: "overReel" },
      { kind: "Video", enabled: true },
    ]);
    expect(canSwitchTo("Reel", shape)).toBe(false);
    expect(canSwitchTo("Video", shape)).toBe(true);
  });

  it("inferKind: any video wins, else Photo", () => {
    expect(inferKind({ videos: 1, duration: 12 })).toBe("Reel");
    expect(inferKind({ videos: 1, duration: 300 })).toBe("Video");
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

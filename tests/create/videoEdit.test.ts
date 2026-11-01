// Trim and Sound (create-v3 5.7 and 5.11): the support check's decisions, the range rules, the
// filmstrip's handles, the size that posts, and the OPFS sweep. Pure, so in node; the copy itself
// is checked on real MP4s in Chromium (scratchpad create-v3/v3b/trim) and in videoCopy.test.ts.
import { describe, expect, it } from "vitest";
import {
  EDIT_CHUNK_BYTES,
  KEYFRAME_LIMIT,
  STALE_EDIT_MS,
  clampTrim,
  collabReelOnly,
  coverInRange,
  editErrorCode,
  editFileName,
  editableMime,
  editedBytes,
  formatTrimTime,
  kindFixed,
  kindForLength,
  nextKeyframe,
  normalizeTrim,
  postedRange,
  postedSeconds,
  prevKeyframe,
  rangeSampleTimes,
  snapStart,
  spaceNeeded,
  staleEdits,
  storageCheck,
  trimCap,
  videoEdited,
} from "../../src/lib/create/videoEdit";
import {
  HANDLE_W,
  dragEnd,
  dragStart,
  endKey,
  releaseStart,
  startKey,
  stripTime,
  stripX,
} from "../../src/components/create/edit/trimLogic";
import { VIDEO_TRIM } from "../../src/components/create/flags";
import { collab, draft, video } from "./fixtures";

/** Keyframes every 1.5 s, as the test clip has, and one 0.53 s in like the spec's. */
const KF = [0, 1.5, 3, 4.5, 6, 7.5, 9, 10.5, 12, 13.5, 15, 16.5, 18, 19.5];
const MB = 1_000_000;

describe("the support check (5.7 videoEditSupport), before the file is read", () => {
  const roomy = { opfs: true, estimate: { quota: 2_000 * MB, usage: 100 * MB } };

  it("takes MP4 and MOV only (WebM later)", () => {
    expect(editableMime("video/mp4")).toBe(true);
    expect(editableMime("video/quicktime")).toBe(true);
    expect(editableMime("video/webm")).toBe(false);
    expect(storageCheck("video/webm", 10 * MB, roomy)).toEqual({
      ok: false,
      reason: "unsupported",
    });
  });

  it("needs OPFS with createWritable, and an estimate", () => {
    expect(storageCheck("video/mp4", 10 * MB, { ...roomy, opfs: false })).toEqual({
      ok: false,
      reason: "noStorage",
    });
    expect(storageCheck("video/mp4", 10 * MB, { opfs: true, estimate: null })).toEqual({
      ok: false,
      reason: "noStorage",
    });
    expect(storageCheck("video/mp4", 10 * MB, roomy)).toBeNull();
  });

  it("needs 1.2 × the file + 50 MB free, and says how much to free", () => {
    expect(spaceNeeded(107 * MB)).toBe(Math.ceil(1.2 * 107 * MB + 50 * MB));
    const full = { opfs: true, estimate: { quota: 1_000 * MB, usage: 900 * MB } };
    // 107 MB needs 178.4 MB; 100 MB is free.
    expect(storageCheck("video/mp4", 107 * MB, full)).toEqual({
      ok: false,
      reason: "lowSpace",
      need: Math.ceil(1.2 * 107 * MB + 50 * MB) - 100 * MB,
    });
    const just = { opfs: true, estimate: { quota: spaceNeeded(107 * MB), usage: 0 } };
    expect(storageCheck("video/mp4", 107 * MB, just)).toBeNull();
  });

  it("writes in 16 MiB chunks and lists at most 2,000 keyframes", () => {
    expect(EDIT_CHUNK_BYTES).toBe(16 * 1024 * 1024);
    expect(KEYFRAME_LIMIT).toBe(2000);
  });
});

describe("where a copy-only cut starts (a keyframe)", () => {
  it("moves forward to the first keyframe at or after the drag", () => {
    expect(snapStart(10.47, KF)).toBe(10.5);
    expect(snapStart(10.5, KF)).toBe(10.5);
    expect(snapStart(10.5004, KF)).toBe(10.5);
    expect(snapStart(0, KF)).toBe(0);
    // Past the last keyframe: the last one (nothing later to start on).
    expect(snapStart(19.9, KF)).toBe(19.5);
    // An editing app's export with keyframes 2 to 10 s apart.
    expect(snapStart(2.1, [0, 9.8, 19.6])).toBe(9.8);
  });

  it("Earlier cut and Later cut step from keyframe to keyframe", () => {
    expect(prevKeyframe(10.5, KF)).toBe(9);
    expect(nextKeyframe(10.5, KF)).toBe(12);
    expect(prevKeyframe(0, KF)).toBeNull();
    expect(nextKeyframe(19.5, KF)).toBeNull();
  });
});

describe("the range", () => {
  it("is at least 1 s, inside the clip, at most the cap", () => {
    expect(clampTrim({ start: 5, end: 5.4 }, 47)).toEqual({ start: 5, end: 6 });
    expect(clampTrim({ start: -2, end: 60 }, 47)).toEqual({ start: 0, end: 47 });
    expect(clampTrim({ start: 0, end: 120 }, 134, 90)).toEqual({ start: 0, end: 90 });
    expect(clampTrim({ start: 46.8, end: 47 }, 47)).toEqual({ start: 46, end: 47 });
  });

  it("the whole clip is no trim", () => {
    expect(normalizeTrim({ start: 0, end: 47 }, 47)).toBeNull();
    expect(normalizeTrim({ start: 0.0004, end: 46.9996 }, 47)).toBeNull();
    expect(normalizeTrim({ start: 0, end: 40 }, 47)).toEqual({ start: 0, end: 40 });
    expect(normalizeTrim(null, 47)).toBeNull();
  });

  it("caps at 90 s as a Reel the creator chose, or in a Reel-only booking; else the clip", () => {
    const d = (over = {}) => draft({ kind: "Reel", media: [video({ duration: 134 })], ...over });
    expect(trimCap(d(), 134)).toBe(134);
    expect(trimCap(d({ kindLocked: true }), 134)).toBe(90);
    expect(trimCap(d({ kind: "Video", kindLocked: true }), 134)).toBe(134);
    expect(trimCap(d({ collab: collab({ allowedTypes: ["Reel"] }) }), 134)).toBe(90);
    expect(trimCap(d({ collab: collab({ allowedTypes: ["Reel", "Video"] }) }), 134)).toBe(134);
    expect(collabReelOnly(collab({ allowedTypes: ["Reel"] }))).toBe(true);
    expect(collabReelOnly(collab({ allowedTypes: ["Video"] }))).toBe(false);
  });

  it("the kind follows the trimmed length unless it is fixed", () => {
    expect(kindForLength(90)).toBe("Reel");
    expect(kindForLength(90.0004)).toBe("Reel");
    expect(kindForLength(90.1)).toBe("Video");
    expect(kindFixed(draft({ kindLocked: true }))).toBe(true);
    expect(kindFixed(draft({ collab: collab({ allowedTypes: ["Reel"] }) }))).toBe(true);
    expect(kindFixed(draft({ collab: collab({ allowedTypes: ["Video"] }) }))).toBe(true);
    expect(kindFixed(draft({ collab: collab({ allowedTypes: ["Reel", "Video"] }) }))).toBe(false);
    expect(kindFixed(draft({ collab: collab({ allowedTypes: undefined }) }))).toBe(false);
    expect(kindFixed(draft())).toBe(false);
  });

  it("the posted range and length: the trim, else the clip, unknown when the clip's is", () => {
    const clip = video({ duration: 134 });
    expect(postedRange(draft({ media: [clip] }))).toEqual({ start: 0, end: 134 });
    expect(postedSeconds(draft({ media: [clip], trim: { start: 10.5, end: 52 } }))).toBe(41.5);
    expect(postedSeconds(draft({ media: [video({ duration: null })] }))).toBeNull();
  });

  it("edits that need the copy path: a trim or Sound off, on a video only", () => {
    const clip = video({ duration: 47 });
    expect(videoEdited(draft({ media: [clip] }))).toBe(false);
    expect(videoEdited(draft({ media: [clip], trim: { start: 0, end: 30 } }))).toBe(true);
    expect(videoEdited(draft({ media: [clip], mute: true }))).toBe(true);
    expect(videoEdited(draft({ mute: true }))).toBe(false);
  });
});

describe("what the data line says (5.7)", () => {
  it("the original's bytes in proportion to the kept length, less 16 KB/s with Sound off", () => {
    const clip = video({ duration: 60, bytes: 107 * MB });
    expect(editedBytes(draft({ media: [clip] }))).toBe(107 * MB);
    expect(editedBytes(draft({ media: [clip], trim: { start: 0, end: 30 } }))).toBe(53.5 * MB);
    expect(editedBytes(draft({ media: [clip], mute: true }))).toBe(107 * MB - 16_000 * 60);
    expect(editedBytes(draft({ media: [clip], trim: { start: 30, end: 45 }, mute: true }))).toBe(
      Math.round(107 * MB * 0.25 - 16_000 * 15),
    );
    // Unknown length: the whole file.
    expect(editedBytes(draft({ media: [video({ duration: null, bytes: 9 })], mute: true }))).toBe(
      9,
    );
  });
});

describe("the readout and the cover", () => {
  it("times read to a tenth: 0:10.5, 1:30.0, 1:02:03.4", () => {
    expect(formatTrimTime(10.5)).toBe("0:10.5");
    expect(formatTrimTime(41.54)).toBe("0:41.5");
    expect(formatTrimTime(90)).toBe("1:30.0");
    expect(formatTrimTime(3723.4)).toBe("1:02:03.4");
    expect(formatTrimTime(59.96)).toBe("1:00.0");
    expect(formatTrimTime(-1)).toBe("0:00.0");
  });

  it("the cover is chosen inside the range; the default samples 10, 30 and 50 % of it", () => {
    expect(coverInRange(5, { start: 10.5, end: 52 })).toBe(false);
    expect(coverInRange(10.5, { start: 10.5, end: 52 })).toBe(true);
    expect(coverInRange(null, { start: 10.5, end: 52 })).toBe(true);
    expect(rangeSampleTimes({ start: 10, end: 60 })).toEqual([15, 25, 35]);
    // The whole clip: as before (cover.ts coverSampleTimes).
    expect(rangeSampleTimes({ start: 0, end: 47 })).toEqual([4.7, 14.1, 23.5]);
    for (const t of rangeSampleTimes({ start: 89, end: 90 })) {
      expect(t).toBeGreaterThanOrEqual(89);
      expect(t).toBeLessThanOrEqual(90);
    }
  });
});

describe("the Trim panel's handles", () => {
  it("map time to the frames between the handles and back", () => {
    expect(HANDLE_W).toBe(24);
    expect(stripTime(155, 310, 60)).toBe(30);
    expect(stripX(30, 310, 60)).toBe(155);
    expect(stripTime(-5, 310, 60)).toBe(0);
    expect(stripX(90, 310, 60)).toBe(310);
  });

  it("Start stops 1 s before the end, and within the Reel cap of it", () => {
    const r = { start: 10, end: 40 };
    expect(dragStart(39.5, r, 134)).toEqual({ value: 39, limit: "min" });
    expect(dragStart(5, r, 134)).toEqual({ value: 5, limit: null });
    expect(dragStart(5, { start: 100, end: 120 }, 90)).toEqual({ value: 30, limit: "cap" });
  });

  it("End stops 1 s after the start, at the cap (ticking) and at the clip's end", () => {
    const r = { start: 10, end: 40 };
    expect(dragEnd(10.2, r, 134, 134)).toEqual({ value: 11, limit: "min" });
    expect(dragEnd(120, r, 134, 90)).toEqual({ value: 100, limit: "cap" });
    expect(dragEnd(200, r, 134, 134)).toEqual({ value: 134, limit: null });
  });

  it("Start let go lands on the next keyframe, or the last that keeps 1 s", () => {
    expect(releaseStart(10.47, { start: 10.47, end: 40 }, KF, 47, 47)).toEqual({
      start: 10.5,
      end: 40,
    });
    // The next cut would leave 0.5 s: the one before it.
    expect(releaseStart(12.4, { start: 12.4, end: 13 }, KF, 20, 20)).toEqual({
      start: 12,
      end: 13,
    });
    // Only an earlier cut keeps 1 s: that one.
    expect(releaseStart(0.2, { start: 0.2, end: 1 }, [0, 1.5], 3, 3)).toEqual({ start: 0, end: 1 });
    // No cut keeps 1 s before the end: the end moves out.
    expect(releaseStart(0.2, { start: 0.2, end: 1 }, [0.5, 1.5], 3, 3)).toEqual({
      start: 0.5,
      end: 1.5,
    });
  });

  it("keys: Start steps cut to cut, End 0.1 s (1 s with Page keys), Home and End", () => {
    const r = { start: 10.5, end: 40 };
    expect(startKey("ArrowLeft", r, KF, 134)).toEqual({ value: 9, limit: null });
    expect(startKey("ArrowRight", r, KF, 134)).toEqual({ value: 12, limit: null });
    expect(startKey("Home", r, KF, 134)).toEqual({ value: 0, limit: null });
    // The last cut that leaves at least 1 s.
    expect(startKey("End", r, KF, 134)).toEqual({ value: 19.5, limit: null });
    expect(startKey("ArrowRight", { start: 18, end: 19.4 }, KF, 134)).toEqual({
      value: 18,
      limit: "min",
    });
    expect(startKey("x", r, KF, 134)).toBeNull();
    expect(endKey("ArrowRight", r, 47, 47)).toEqual({ value: 40.1, limit: null });
    expect(endKey("ArrowLeft", r, 47, 47)).toEqual({ value: 39.9, limit: null });
    expect(endKey("PageUp", r, 47, 47)).toEqual({ value: 41, limit: null });
    expect(endKey("Home", r, 47, 47)).toEqual({ value: 11.5, limit: null });
    expect(endKey("End", r, 47, 47)).toEqual({ value: 47, limit: null });
    expect(endKey("ArrowRight", { start: 0, end: 90 }, 134, 90)).toEqual({
      value: 90,
      limit: "cap",
    });
  });
});

describe("files in OPFS (5.11)", () => {
  it("are named by the job, safely", () => {
    expect(editFileName("job-lx2-0")).toBe("job-lx2-0.mp4");
    expect(editFileName("../x/y")).toBe(".._x_y.mp4");
  });

  it("the sweep deletes copies over 24 h old that no job claims", () => {
    const now = 10 * STALE_EDIT_MS;
    const entries = [
      { name: "job-a.mp4", lastModified: now - STALE_EDIT_MS - 1 },
      { name: "job-b.mp4", lastModified: now - STALE_EDIT_MS - 1 },
      { name: "job-c.mp4", lastModified: now - 1000 },
    ];
    expect(staleEdits(entries, now, ["job-b"])).toEqual(["job-a.mp4"]);
  });

  it("a full disk is edit_space; anything else edit_failed", () => {
    expect(editErrorCode(Object.assign(new Error("x"), { name: "QuotaExceededError" }))).toBe(
      "edit_space",
    );
    expect(editErrorCode(new Error("The disk is full"))).toBe("edit_space");
    expect(editErrorCode(new Error("Unsupported codec"))).toBe("edit_failed");
    expect(editErrorCode("nope")).toBe("edit_failed");
  });
});

describe("as shipped", () => {
  it("VIDEO_TRIM is off until the real-phone check D6 passes", () => {
    expect(VIDEO_TRIM).toBe(false);
  });
});

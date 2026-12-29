// Brand bookings narrow the type (spec 4.3): automatic sibling switches, the mismatch card, a
// Post-only booking, content_type following the final type, and allowedTypes as Collabs builds them.
import { describe, expect, it } from "vitest";
import { pickerFor } from "../../src/components/create/createMachine";
import {
  collabAccept,
  collabDefaultKind,
  contentTypeFor,
  fitCollab,
  typeOptions,
} from "../../src/lib/create/inferType";
import { rejectionCopy, validatePicked } from "../../src/lib/create/validatePicked";
import { asBookings, collabContextFor } from "../../src/lib/collab/model";
import { relayBooking, relayList } from "../collab/fixtures/collab";
import { collab, okPhoto, okVideo } from "./fixtures";

describe("automatic switch to a sibling", () => {
  it("Reel to Video always works when only Video is booked", () => {
    const c = collab({ contentType: "video", allowedTypes: ["Video"] });
    expect(fitCollab("Reel", 30, c)).toEqual({
      ok: true,
      kind: "Video",
      contentType: "video",
      switched: true,
    });
    const out = validatePicked([okVideo({ duration: 30 })], { intent: "brand", collab: c });
    expect(out).toMatchObject({ status: "ok", kind: "Video", contentType: "video" });
    if (out.status === "ok") {
      expect(out.notes).toEqual([{ key: "note.switched", kind: "Video", collab: c }]);
    }
  });

  it("Video to Reel (stored) works at any length: no 90 s cap", () => {
    const c = collab({ allowedTypes: ["Reel"] });
    for (const d of [90, 134, 3600, null]) {
      expect(fitCollab("Video", d, c)).toMatchObject({ ok: true, kind: "Reel", switched: true });
    }
  });

  it("an allowed kind stays as it is", () => {
    const c = collab({ allowedTypes: ["Reel", "Video"] });
    expect(fitCollab("Reel", 20, c)).toEqual({
      ok: true,
      kind: "Reel",
      contentType: "reel",
      switched: false,
    });
  });
});

describe("no legal type: the mismatch card", () => {
  it("a 2:14 video for a key `reel` booking (a Home video) fits as it is", () => {
    const c = collab({ allowedTypes: ["Reel"] });
    const out = validatePicked([okVideo({ duration: 134 })], { intent: "brand", collab: c });
    expect(out).toMatchObject({ status: "ok", kind: "Reel", contentType: "reel" });
  });

  it("photos for a key `reel` booking ask for a video, with no length", () => {
    const c = collab({ contentType: "reel", allowedTypes: ["Reel"] });
    const out = validatePicked([okPhoto()], { intent: "brand", collab: c });
    if (out.status !== "rejected") throw new Error(out.status);
    expect(rejectionCopy(out.card)).toEqual({
      // Stored Reel is a Home "video" since 1 Nov 2026.
      title: "Safaricom booked a video",
      body: "Choose a video.",
    });
  });

  it("photos for a Video-only booking (a Reels-tab reel) ask for a video file", () => {
    const c = collab({ contentType: "video", allowedTypes: ["Video"] });
    const out = validatePicked([okPhoto()], { intent: "brand", collab: c });
    if (out.status !== "rejected") throw new Error(out.status);
    expect(rejectionCopy(out.card)).toEqual({
      title: "Safaricom booked a reel",
      body: "Choose a video.",
    });
  });

  it("a video for a Photo-only booking asks for photos", () => {
    const c = collab({ contentType: "photo", allowedTypes: ["Photo"] });
    const out = validatePicked([okVideo()], { intent: "brand", collab: c });
    if (out.status !== "rejected") throw new Error(out.status);
    expect(rejectionCopy(out.card).body).toBe("Choose up to 10 photos.");
  });

  it("a mixed pick keeps only what the booking takes, so no dialog", () => {
    const c = collab({ allowedTypes: ["Reel"] });
    const out = validatePicked([okPhoto(), okVideo({ duration: 20 })], {
      intent: "brand",
      collab: c,
    });
    expect(out).toMatchObject({ status: "ok", kind: "Reel" });
  });
});

describe("a booking whose only type is post", () => {
  // CONTEST_ENABLED is off (and the contest is not built), so a Post is a Photo sent as "post".
  const c = collab({ contentType: "post", allowedTypes: ["Post"] });

  it("opens as a Photo and posts with content_type post", () => {
    expect(collabDefaultKind(c)).toBe("Photo");
    expect(contentTypeFor("Photo", c)).toBe("post");
    expect(validatePicked([okPhoto()], { intent: "brand", collab: c })).toMatchObject({
      status: "ok",
      kind: "Photo",
      contentType: "post",
    });
  });

  it("the type menu offers Photo only", () => {
    expect(typeOptions({ media: "photos", duration: null, collab: c })).toEqual([
      { kind: "Photo", enabled: true },
    ]);
  });
});

describe("content_type follows the final type (rule 5)", () => {
  it.each([
    ["Reel", ["Reel"], "reel"],
    ["Video", ["Video"], "video"],
    ["Photo", ["Photo"], "photo"],
    ["Photo", ["Photo", "Post"], "photo"],
    ["Photo", ["Post"], "post"],
  ] as const)("%s with %j sends %s", (kind, allowed, want) => {
    expect(contentTypeFor(kind, collab({ allowedTypes: [...allowed] }))).toBe(want);
  });

  it("a Reel switched to Video by the creator sends video", () => {
    const c = collab({ allowedTypes: ["Reel", "Video"] });
    expect(contentTypeFor("Video", c)).toBe("video");
  });
});

describe("allowedTypes from collabContextFor, and the picker it opens", () => {
  it("a reel and a photo booking allows both and opens the mixed picker", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({
          status: "in_progress",
          deliverables_breakdown: { reel: { count: 1 }, photo: { count: 2 } },
        }),
      ),
    );
    const c = collabContextFor(b);
    expect([...(c.allowedTypes ?? [])].sort()).toEqual(["Photo", "Reel"]);
    expect(collabAccept(c)).toBe("image/*,video/*");
    expect(pickerFor("brand", { collab: c })).toEqual({
      input: "upload",
      accept: "image/*,video/*",
      multiple: true,
    });
  });

  it("a reel-only booking opens the video picker", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({ status: "in_progress", deliverables_breakdown: { reel: { count: 1 } } }),
      ),
    );
    const c = collabContextFor(b);
    expect(c.allowedTypes).toEqual(["Reel"]);
    expect(pickerFor("brand", { collab: c })).toEqual({
      input: "videos",
      accept: "video/*",
      multiple: false,
    });
  });

  it("a photo or post booking opens the photo picker, several at a time", () => {
    const [b] = asBookings(
      relayList(
        relayBooking({ status: "in_progress", deliverables_breakdown: { post: { count: 1 } } }),
      ),
    );
    const c = collabContextFor(b);
    expect(c.allowedTypes).toEqual(["Post"]);
    expect(pickerFor("brand", { collab: c })).toEqual({
      input: "images",
      accept: "image/*",
      multiple: true,
    });
  });
});

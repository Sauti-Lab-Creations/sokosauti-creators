// The upload feedback's choices (spec S13 to S16, 5.8): which job home's row speaks for, how a job
// is read aloud and announced, which failure block the tray shows, and the local post JustPosted
// shows before the server's copy arrives.
import { describe, expect, it } from "vitest";
import {
  announcement,
  barTone,
  creatorOf,
  failCodeFor,
  fitsCategory,
  jobThumb,
  localPost,
  localRatio,
  profileShareUrl,
  rowJobFor,
  spokenLabel,
  stopTarget,
} from "../../src/components/upload/uploadUi";
import { newJob, type Job } from "../../src/lib/upload/uploadMachine";
import { collab, draft, photo, video } from "../create/fixtures";

const MB = 1_000_000;

function job(over: Partial<Job> = {}, d = draft({ kind: "Reel", media: [video()] })): Job {
  return {
    ...newJob({
      id: over.id ?? "j",
      ownerId: "u1",
      draft: d,
      thumbUrl: "blob:thumb",
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
      now: 0,
    }),
    ...over,
  };
}

const CREATOR = {
  id: "00000000-0000-4000-8000-0000000000aa",
  handle: "amina",
  display_name: "Amina Wanjiru",
  avatar_url: null,
  verified: true,
};

describe("home's top slot (S13)", () => {
  it("shows a post under 'All' or its own topic only", () => {
    expect(fitsCategory("All", null)).toBe(true);
    expect(fitsCategory("All", "Comedy")).toBe(true);
    expect(fitsCategory("Comedy", "Comedy")).toBe(true);
    expect(fitsCategory("Fashion", "Comedy")).toBe(false);
    expect(fitsCategory("Fashion", null)).toBe(false);
  });

  it("speaks for the first post not yet live that fits the filter", () => {
    const live = job({ id: "a", status: "live", topic: "Comedy" });
    const fashion = job({ id: "b", status: "uploading", topic: "Fashion" });
    const comedy = job({ id: "c", status: "queued", topic: "Comedy" });
    expect(rowJobFor([live, fashion, comedy], "All", null)?.id).toBe("b");
    expect(rowJobFor([live, fashion, comedy], "Comedy", null)?.id).toBe("c");
    expect(rowJobFor([live], "All", null)).toBeNull();
  });

  it("keeps the post whose live moment is on screen", () => {
    const live = job({ id: "a", status: "live" });
    const next = job({ id: "b", status: "uploading" });
    expect(rowJobFor([live, next], "All", "a")?.id).toBe("a");
    // A held job that is gone falls back to the next one.
    expect(rowJobFor([next], "All", "a")?.id).toBe("b");
  });
});

describe("reading a job aloud (2.5)", () => {
  const up = job({ status: "uploading", displayPct: 42, sentBytes: 12 * MB, totalBytes: 31 * MB });

  it("says the progress while the post moves", () => {
    expect(spokenLabel(up)).toBe("Posting your video, 42 percent. Double-tap for details.");
  });

  it("says what stopped it otherwise, never a stale percentage", () => {
    expect(spokenLabel({ ...up, status: "paused" })).toBe(
      "Posting your video. Post paused. Double-tap for details.",
    );
    expect(spokenLabel({ ...up, status: "failed" })).toBe(
      "Posting your video. Not posted. Double-tap for details.",
    );
    expect(spokenLabel({ ...up, status: "waiting_network" })).toBe(
      "Posting your video. Waiting for a connection, 42%. Double-tap for details.",
    );
    expect(spokenLabel({ ...up, status: "live" })).toBe("Your video is live");
    const unsent = { ...up, status: "live_unsent" as const, collab: collab() };
    expect(spokenLabel(unsent)).toBe(
      "Delivering to Safaricom. Live, but not sent to Safaricom. Double-tap for details.",
    );
  });

  it("announces nothing on first sight", () => {
    expect(announcement(null, up)).toBeNull();
  });

  it("announces every 25%", () => {
    const at = (pct: number) => ({ ...up, displayPct: pct });
    expect(announcement({ pct: 20, status: "uploading" }, at(24))).toBeNull();
    expect(announcement({ pct: 24, status: "uploading" }, at(26))).toBe("25 percent posted");
    expect(announcement({ pct: 49, status: "uploading" }, at(76))).toBe("75 percent posted");
  });

  it("announces a wait, a failure and live once, when they start", () => {
    const prev = { pct: 42, status: "uploading" as const };
    expect(announcement(prev, { ...up, status: "waiting_network" })).toBe(
      "Posting your video. Waiting for a connection, 42%. Double-tap for details.",
    );
    expect(announcement(prev, { ...up, status: "failed" })).toBe(
      "Posting your video. Not posted. Double-tap for details.",
    );
    expect(announcement({ pct: 99, status: "creating" }, { ...up, status: "live" })).toBe(
      "Your video is live",
    );
    expect(announcement({ pct: 42, status: "failed" }, { ...up, status: "failed" })).toBeNull();
    // Quiet stages are not announced by name.
    expect(announcement({ pct: 92, status: "uploading" }, { ...up, status: "validating" })).toBe(
      null,
    );
  });
});

describe("the bar's look", () => {
  it.each([
    ["uploading", "progress"],
    ["checking", "progress"],
    ["reconnecting", "warning"],
    ["waiting_network", "idle"],
    ["waiting_wifi", "idle"],
    ["paused", "idle"],
    ["failed", "idle"],
    ["live_unsent", "idle"],
    ["live", "done"],
  ] as const)("%s → %s", (status, tone) => {
    expect(barTone(job({ status }))).toBe(tone);
  });
});

describe("the tray's failure block (5.8)", () => {
  it("names the block for a stopped post, none while it works", () => {
    expect(failCodeFor(job({ status: "uploading" }))).toBeNull();
    expect(failCodeFor(job({ status: "reconnecting" }))).toBeNull();
    expect(failCodeFor(job({ status: "paused" }))).toBe("network");
    expect(failCodeFor(job({ status: "waiting_network" }))).toBe("offline");
    expect(failCodeFor(job({ status: "live_unsent" }))).toBe("relay");
    expect(
      failCodeFor(job({ status: "failed", error: { code: "bad_file", retryable: false } })),
    ).toBe("bad_file");
    expect(failCodeFor(job({ status: "failed", error: null }))).toBe("unknown");
  });
});

describe("JustPosted's local post (S16-a)", () => {
  it("a reel plays the phone's own video under the captured cover", () => {
    const v = video({ url: "blob:video", width: 1080, height: 1920 });
    const d = draft({ kind: "Reel", media: [v], caption: "Hello Nairobi", topic: "Comedy" });
    const post = localPost(job({ status: "live", liveAt: 5000, postId: d.id }, d), CREATOR);
    expect(post).toMatchObject({
      id: d.id,
      type: "Reel",
      caption: "Hello Nairobi",
      category: "Comedy",
      cover_url: "blob:thumb",
      trailer_url: "blob:video",
      media_url: "blob:video",
      slides: [],
      collab_brand: null,
      creator: CREATOR,
      likes: 0,
      created_at: new Date(5000).toISOString(),
    });
  });

  it("a carousel shows every photo's preview; one photo shows none", () => {
    const four = [1, 2, 3, 4].map((i) => photo({ previewUrl: `blob:p${i}` }));
    const carousel = localPost(job({}, draft({ media: four })), CREATOR);
    expect(carousel?.cover_url).toBe("blob:p1");
    expect(carousel?.slides).toEqual(["blob:p1", "blob:p2", "blob:p3", "blob:p4"]);
    const one = localPost(job({}, draft({ media: [photo({ previewUrl: "blob:x" })] })), CREATOR);
    expect(one).toMatchObject({ cover_url: "blob:x", slides: [] });
  });

  it("uses the prepared files once there are, with their shape (create-v3 1.4 item 13)", () => {
    // A 3:2 photo posted at 1:1: the card starts square, the baked JPEG, not the 3:2 preview.
    const d = draft({
      media: [photo({ previewUrl: "blob:p1", width: 3000, height: 2000 })],
      aspect: "1:1",
    });
    const prepared = job(
      { local: { cover: "blob:baked1", slides: ["blob:baked1"], width: 1440, height: 1440 } },
      d,
    );
    expect(localPost(prepared, CREATOR)).toMatchObject({ cover_url: "blob:baked1" });
    expect(localRatio(prepared)).toBe(1);
    // Before it is prepared nothing is known about the post's shape yet.
    expect(localRatio(job({}, d))).toBeNull();
    // A Reel's card takes the clip's shape at once.
    const reel = job({}, draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] }));
    expect(localRatio(reel)).toBeCloseTo(9 / 16);
    const carousel = job(
      { local: { cover: "blob:b1", slides: ["blob:b1", "blob:b2"], width: 1152, height: 1440 } },
      draft({ media: [photo({ previewUrl: "blob:p1" }), photo({ previewUrl: "blob:p2" })] }),
    );
    expect(localPost(carousel, CREATOR)?.slides).toEqual(["blob:b1", "blob:b2"]);
    expect(localRatio(carousel)).toBe(0.8);
  });

  it("is credited and titled the way createPost was sent", () => {
    const d = draft({ kind: "Reel", media: [video()], collab: collab() });
    const j = job({ post: { title: "Reel by Amina Wanjiru", caption: "" } }, d);
    expect(localPost(j, CREATOR)).toMatchObject({
      collab_brand: "Safaricom",
      title: "Reel by Amina Wanjiru",
    });
    const paid = draft({ media: [photo()], paid: { on: true, brand: " Tusker " } });
    expect(localPost(job({}, paid), CREATOR)?.collab_brand).toBe("Tusker");
  });

  it("labels brand work Paid partnership only when createPost wrote its booking", () => {
    const d = draft({ kind: "Reel", media: [video()], collab: collab() });
    const booked = localPost(job({ post: { title: "t", caption: "", booked: true } }, d), CREATOR);
    expect(booked?.paid).toMatchObject({ kind: "booked", brand: { name: "Safaricom" } });
    // Posted the plain way (0021 not applied, or no brand in SokoSauti's answer): what the server
    // will show, the brand in neutral words, never a shield it didn't confirm.
    for (const post of [
      { title: "t", caption: "", booked: false },
      { title: "t", caption: "" },
    ]) {
      expect(localPost(job({ post }, d), CREATOR)?.paid).toEqual({
        kind: "deal",
        brand: "Safaricom",
        fromBooking: true,
      });
    }
    const paid = draft({ media: [photo()], paid: { on: true, brand: "Tusker" } });
    expect(localPost(job({}, paid), CREATOR)?.paid).toEqual({ kind: "deal", brand: "Tusker" });
  });

  it("is null once the job no longer holds its media", () => {
    expect(localPost({ ...job(), draft: null }, CREATOR)).toBeNull();
    const noPreview = draft({ media: [photo({ previewUrl: null })] });
    expect(localPost(job({}, noPreview), CREATOR)).toBeNull();
    expect(localPost({ ...job(), thumbUrl: null }, CREATOR)).toBeNull();
  });

  it("takes the creator from their profile", () => {
    expect(creatorOf({ ...CREATOR, is_premium: true, display_name: "  " })).toMatchObject({
      display_name: "amina",
      verified: true,
    });
    // The badge is Premium's: verified without Premium shows none (src/lib/verifiedBadge.ts).
    expect(creatorOf({ ...CREATOR, is_premium: false })).toMatchObject({ verified: false });
    expect(creatorOf({ id: "x", handle: "" })).toBeNull();
    expect(creatorOf(null)).toBeNull();
  });
});

describe("the first-post share link (S16-c)", () => {
  it("is the public profile, without the @ and in lower case", () => {
    expect(profileShareUrl("Amina")).toBe("https://creators.sokosauti.com/c/amina");
    expect(profileShareUrl("@amina")).toBe("https://creators.sokosauti.com/c/amina");
    expect(profileShareUrl(null)).toBeNull();
    expect(profileShareUrl("  ")).toBeNull();
  });
});

describe("the Stop dialog", () => {
  it("stays for a post that can still be stopped, and goes once it is being created", () => {
    const uploading = job({ id: "a", status: "uploading" });
    expect(stopTarget([uploading], "a")).toBe(uploading);
    const validating = job({ id: "a", status: "validating" });
    expect(stopTarget([validating], "a")).toBe(validating);
    // Validation finished while the dialog was open: the post may be live now.
    expect(stopTarget([job({ id: "a", status: "creating", createSent: true })], "a")).toBeNull();
    expect(stopTarget([job({ id: "a", status: "delivering", createSent: true })], "a")).toBeNull();
    expect(stopTarget([job({ id: "a", status: "live" })], "a")).toBeNull();
    expect(stopTarget([uploading], null)).toBeNull();
    expect(stopTarget([], "a")).toBeNull();
  });
});

describe("a job's thumbnail (create-v3 5.10)", () => {
  const usiku = {
    look: "usiku" as const,
    strength: 100,
    light: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, fade: 0, vignette: 0 },
  };

  it("shows the picked photo with its look until the baked cover takes over", () => {
    const looked = job({}, draft({ media: [photo()], edit: usiku }));
    expect(jobThumb(looked)).toEqual({
      url: "blob:thumb",
      filter: "contrast(0.98) brightness(0.93) saturate(0.88) hue-rotate(-4deg)",
    });
    const baked = { ...looked, local: { cover: "blob:baked", slides: [], width: 4, height: 5 } };
    // The baked cover already holds the look: no filter on top.
    expect(jobThumb(baked)).toEqual({ url: "blob:baked" });
  });

  it("never filters a video's cover, a GIF or a post without a look", () => {
    expect(jobThumb(job())).toEqual({ url: "blob:thumb" });
    expect(jobThumb(job({}, draft({ media: [photo({ gif: true })], edit: usiku })))).toEqual({
      url: "blob:thumb",
    });
    expect(jobThumb(job({}, draft({ media: [photo()] })))).toEqual({ url: "blob:thumb" });
    expect(jobThumb(job({ draft: null, thumbUrl: null }))).toEqual({ url: null });
  });
});

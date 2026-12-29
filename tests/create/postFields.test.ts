// The saved fields (spec 4.4 and 4.6): the hidden title, the default topic, industry, HD, and the
// createPost input each post type sends.
import { describe, expect, it, vi } from "vitest";
import {
  INDUSTRY_FOR,
  deriveTitle,
  industryFor,
  isHd,
  linkMatch,
  newPostInput,
  topicDefault,
  topicOrder,
} from "../../src/lib/create/postFields";
import { CATEGORIES, INDUSTRIES, POST_TOPICS } from "../../src/lib/creator-data";
import { collab, draft, photo, video } from "./fixtures";

describe("deriveTitle", () => {
  it("uses the first non-empty caption line, trimmed", () => {
    expect(deriveTitle("\n\n  Sunday market run  \nmore words", "Reel", "Amina")).toBe(
      "Sunday market run",
    );
  });

  it("cuts at 140 characters", () => {
    const long = "a".repeat(200);
    expect(deriveTitle(long, "Photo", "Amina")).toHaveLength(140);
  });

  it("counts the cut the way CreateSchema does (UTF-16), never splitting an emoji", () => {
    const title = deriveTitle("a" + "😂".repeat(100), "Photo", "Amina");
    expect(title.length).toBeLessThanOrEqual(140);
    expect(title).toBe("a" + "😂".repeat(69));
  });

  it("falls back to '{Type} by {name}', never 'by you'", () => {
    // Today's words (owner, 1 Nov 2026): stored Reel is a "Video", stored Video a "Reel".
    expect(deriveTitle("", "Reel", "Amina Wanjiru")).toBe("Video by Amina Wanjiru");
    expect(deriveTitle("   ", "Video", "Amina Wanjiru")).toBe("Reel by Amina Wanjiru");
    expect(deriveTitle("", "Photo", "Amina Wanjiru")).toBe("Photo by Amina Wanjiru");
    for (const name of ["Amina", "", null]) {
      expect(deriveTitle("", "Reel", name)).not.toMatch(/by you/i);
    }
    expect(deriveTitle("", "Reel", null)).toBe("Video on SokoSauti");
  });
});

describe("topics", () => {
  it("CATEGORIES gains the five new topics; POST_TOPICS is the same list without All", () => {
    expect([...CATEGORIES]).toEqual([
      "All",
      "Fashion",
      "Lifestyle",
      "Tech",
      "Beauty",
      "Travel",
      "Food",
      "Music",
      "Art",
      "Comedy",
      "Fitness",
      "Education",
      "Business",
      "Gaming",
    ]);
    expect([...POST_TOPICS]).toEqual(CATEGORIES.filter((c) => c !== "All"));
  });

  it("topicDefault: last used on this phone, then the niche, then none", () => {
    expect(topicDefault({ lastUsed: "Travel", niche: "Comedy" })).toBe("Travel");
    expect(topicDefault({ lastUsed: null, niche: "comedy" })).toBe("Comedy");
    expect(topicDefault({ lastUsed: "Knitting", niche: "Food" })).toBe("Food");
    expect(topicDefault({ lastUsed: null, niche: "Photography" })).toBeNull();
    expect(topicDefault({ lastUsed: undefined, niche: null })).toBeNull();
  });

  it("the default topic leads the chips", () => {
    const order = topicOrder("Comedy");
    expect(order[0]).toBe("Comedy");
    expect(order).toHaveLength(POST_TOPICS.length);
    expect(new Set(order)).toEqual(new Set(POST_TOPICS));
    expect(topicOrder(null)).toEqual([...POST_TOPICS]);
  });
});

describe("industryFor", () => {
  it.each([
    ["Fashion", "Fashion"],
    ["Lifestyle", "Lifestyle"],
    ["Tech", "Tech"],
    ["Beauty", "Beauty & Skincare"],
    ["Travel", "Travel"],
    ["Food", "Food & Drink"],
    ["Music", "Music"],
    ["Art", "Art & Design"],
    ["Comedy", "Comedy"],
    ["Fitness", "Fitness & Sport"],
    ["Education", "Education"],
    ["Business", "Business"],
    ["Gaming", null],
    [null, null],
  ] as const)("%s files under %s", (topic, industry) => {
    expect(industryFor(topic)).toBe(industry);
  });

  it("every industry it names exists in INDUSTRIES", () => {
    for (const i of Object.values(INDUSTRY_FOR)) {
      if (i) expect(INDUSTRIES).toContain(i);
    }
  });
});

describe("isHd is worked out, never asked", () => {
  it("a video's short side of 1080 or more", () => {
    expect(isHd([video({ width: 1080, height: 1920 })])).toBe(true);
    expect(isHd([video({ width: 720, height: 1280 })])).toBe(false);
    expect(isHd([video({ width: 3840, height: 2160 })])).toBe(true);
  });

  it("a photo's original long edge of 1440 or more", () => {
    expect(isHd([photo({ width: 1440, height: 1080 })])).toBe(true);
    expect(isHd([photo({ width: 1080, height: 1350 })])).toBe(false);
  });

  it("nothing picked is not HD", () => {
    expect(isHd([])).toBe(false);
  });
});

describe("linkMatch names the text a link check objects to", () => {
  it("finds the link inside a caption", () => {
    expect(linkMatch("Shop now at kiosk.co.ke today!")).toBe("kiosk.co.ke");
    expect(linkMatch("see www.example.com.")).toBe("www.example.com");
    expect(linkMatch("no links here")).toBeNull();
  });
});

describe("newPostInput (4.4)", () => {
  const PATHS = { cover: "u/1-a-cover.jpg", media: "u/1-b-media.mp4", slides: [] as string[] };

  it("a Reel sends the cover JPEG, the media as media and trailer, no slides, not normalised", () => {
    const d = draft({ kind: "Reel", media: [video()], caption: "Hello", topic: "Comedy" });
    expect(newPostInput(d, PATHS, "Amina")).toEqual({
      id: d.id,
      type: "Reel",
      title: "Hello",
      caption: "Hello",
      category: "Comedy",
      industry: "Comedy",
      is_hd: true,
      cover_url: PATHS.cover,
      media_url: PATHS.media,
      trailer_url: PATHS.media,
      slides: [],
      collab_brand: null,
      video_normalized: false,
    });
  });

  it("one photo sends its path as the cover and no slides", () => {
    const d = draft({ kind: "Photo", media: [photo()] });
    const input = newPostInput(d, { cover: "u/p0.jpg", media: null, slides: ["u/p0.jpg"] }, "A");
    expect(input).toMatchObject({
      type: "Photo",
      cover_url: "u/p0.jpg",
      media_url: null,
      trailer_url: null,
      slides: [],
      category: null,
      industry: null,
    });
  });

  it("a carousel sends every slide in order, the first as the cover", () => {
    const d = draft({ kind: "Photo", media: [photo(), photo(), photo()] });
    const slides = ["u/p0.jpg", "u/p1.jpg", "u/p2.jpg"];
    expect(newPostInput(d, { cover: slides[0], media: null, slides }, "A")).toMatchObject({
      cover_url: slides[0],
      slides,
    });
  });

  it("the paid label: the booking's brand, or the brand typed when Paid partnership is on", () => {
    const booked = draft({ collab: collab(), paid: { on: true, brand: "Safaricom" } });
    expect(newPostInput(booked, PATHS, "A").collab_brand).toBe("Safaricom");
    const paid = draft({ paid: { on: true, brand: "  Kiosk  " } });
    expect(newPostInput(paid, PATHS, "A").collab_brand).toBe("Kiosk");
    const off = draft({ paid: { on: false, brand: "Kiosk" } });
    expect(newPostInput(off, PATHS, "A").collab_brand).toBeNull();
  });

  it("sends the same id every time, and no location while LOCATION_ENABLED is off", () => {
    const d = draft({ location: " Nairobi " });
    expect(newPostInput(d, PATHS, "A").id).toBe(d.id);
    expect(newPostInput(d, PATHS, "A").id).toBe(newPostInput(d, PATHS, "B").id);
    expect(newPostInput(d, PATHS, "A")).not.toHaveProperty("location");
  });

  it("sends a location once LOCATION_ENABLED is on, only when set, cut to the column", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      LOCATION_ENABLED: true,
    }));
    const { newPostInput: withLocation } = await import("../../src/lib/create/postFields");
    expect(withLocation(draft({ location: " Nairobi " }), PATHS, "A").location).toBe("Nairobi");
    expect(withLocation(draft({ location: "   " }), PATHS, "A")).not.toHaveProperty("location");
    expect(withLocation(draft(), PATHS, "A")).not.toHaveProperty("location");
    expect(withLocation(draft({ location: "x".repeat(80) }), PATHS, "A").location).toHaveLength(60);
    vi.doUnmock("@/components/create/flags");
  });

  it("an empty caption gets the automatic title", () => {
    const d = draft({ kind: "Video", media: [video({ duration: 300 })], caption: "" });
    expect(newPostInput(d, PATHS, "Amina Wanjiru").title).toBe("Reel by Amina Wanjiru");
  });
});

// The one vocabulary (reels-rename SPEC 1.1 and 1.3; owner, 1 Nov 2026: Reel and Video swapped
// names). Stored values never change: posts.type 'Reel' is a Home video, shown "Video"; posts.type
// 'Video' lives in the Reels tab, shown "Reel"; format key 'reel' reads "Video", 'video' "Reel".
// Every older name helper delegates here, so this file pins that they all agree.
import { describe, expect, it } from "vitest";
import {
  FORMAT_KIND,
  KIND_ICON,
  KIND_WORDS,
  LEGACY_LABEL,
  PLACE_LABEL,
  PLACE_OF,
  REELS_PATH,
  REELS_TAB_LABEL,
  displayTitle,
  formatLabel,
  formatPlace,
  formatPlural,
  kindLabel,
  kindNoun,
  kindNouns,
  kindPlural,
  placeLabel,
  postKindOf,
  postPath,
  reelsTabLabel,
} from "../../src/lib/vocabulary";
import {
  kindLabel as createKindLabel,
  kindNoun as createKindNoun,
} from "../../src/components/create/copy";
import { kindPlural as uploadKindPlural } from "../../src/components/upload/copy";
import { postKind, postNoun } from "../../src/lib/bookedPostCopy";
import { tileKind } from "../../src/components/posts/tileLabels";
import {
  deliverableName,
  deliverablesLine,
  deliverablesSentence,
  typeName,
  whatToDeliverText,
} from "../../src/lib/collab/format";
import { RATE_FIELDS, ratePlace } from "../../src/lib/collab/rates";

describe("the vocabulary table (SPEC 1.1)", () => {
  it("swaps the two video kinds' words, in English", () => {
    expect(KIND_WORDS.en.Reel).toEqual({
      label: "Video",
      plural: "Videos",
      noun: "video",
      nouns: "videos",
    });
    expect(KIND_WORDS.en.Video).toEqual({
      label: "Reel",
      plural: "Reels",
      noun: "reel",
      nouns: "reels",
    });
    expect(KIND_WORDS.en.Photo).toEqual({
      label: "Photo",
      plural: "Photos",
      noun: "photo",
      nouns: "photos",
    });
    expect(KIND_WORDS.en.Post.label).toBe("Post");
    expect(KIND_WORDS.en.Write).toEqual(KIND_WORDS.en.Post);
  });

  it("has the Swahili drafts (no plural -s; Picha, Chapisho)", () => {
    expect(KIND_WORDS.sw.Reel).toEqual({
      label: "Video",
      plural: "Video",
      noun: "video",
      nouns: "video",
    });
    expect(KIND_WORDS.sw.Video).toEqual({
      label: "Reel",
      plural: "Reel",
      noun: "reel",
      nouns: "reel",
    });
    expect(KIND_WORDS.sw.Photo).toEqual({
      label: "Picha",
      plural: "Picha",
      noun: "picha",
      nouns: "picha",
    });
    expect(KIND_WORDS.sw.Post).toEqual({
      label: "Chapisho",
      plural: "Machapisho",
      noun: "chapisho",
      nouns: "machapisho",
    });
    expect(PLACE_LABEL.sw).toEqual({ home: "Home", reels: "kichupo cha Reels" });
  });

  it("places each stored kind: a Video (stored Reel) on Home, a Reel (stored Video) in the Reels tab", () => {
    expect(PLACE_OF).toEqual({ Photo: "home", Reel: "home", Video: "reels", Write: "home" });
    expect(PLACE_LABEL.en).toEqual({ home: "Home feed", reels: "Reels tab" });
    expect(placeLabel("Reel")).toBe("Home feed");
    expect(placeLabel("Video")).toBe("Reels tab");
  });

  it("keeps the stored pairing of create_booked_post and FITS: reel ↔ Reel, video ↔ Video", () => {
    expect(FORMAT_KIND).toEqual({ photo: "Photo", reel: "Reel", video: "Video", post: "Post" });
    expect(formatLabel("reel")).toBe("Video");
    expect(formatLabel("video")).toBe("Reel");
    expect(formatLabel("photo")).toBe("Photo");
    expect(formatLabel("post")).toBe("Post");
    expect(formatPlural("reel")).toBe("Videos");
    expect(formatPlural("video")).toBe("Reels");
    expect(formatPlace("reel")).toBe("Home feed");
    expect(formatPlace("video")).toBe("Reels tab");
    expect(formatPlace("photo")).toBe("Home feed");
    expect(formatPlace("post")).toBe("Home feed");
  });

  it("names kinds as labels, plurals and nouns", () => {
    expect(kindLabel("Reel")).toBe("Video");
    expect(kindLabel("Video")).toBe("Reel");
    expect(kindPlural("Reel")).toBe("Videos");
    expect(kindPlural("Video")).toBe("Reels");
    expect(kindNoun("Reel")).toBe("video");
    expect(kindNoun("Video")).toBe("reel");
    expect(kindNoun("Photo")).toBe("photo");
    expect(kindNoun("Photo", 4)).toBe("4 photos");
    expect(kindNouns("Reel")).toBe("videos");
    expect(kindNouns("Video")).toBe("reels");
    expect(kindLabel("Write")).toBe("Post");
  });

  it("names the Reels tab with its own word, Reels in both languages, never a kind's plural", () => {
    expect(REELS_TAB_LABEL).toEqual({ en: "Reels", sw: "Reels" });
    expect(reelsTabLabel()).toBe("Reels");
    expect(reelsTabLabel("en")).toBe("Reels");
    expect(reelsTabLabel("sw")).toBe("Reels");
    // Swahili adds no plural -s to a reel; the tab's name must not follow it.
    expect(KIND_WORDS.sw.Video.plural).toBe("Reel");
    expect(reelsTabLabel("sw")).not.toBe(KIND_WORDS.sw.Video.plural);
  });

  it("draws a video (stored Reel) with Play and a reel (stored Video) with a clapperboard", () => {
    expect(KIND_ICON.Reel.displayName).toMatch(/Play/);
    expect(KIND_ICON.Video.displayName).toMatch(/Clapperboard/);
  });

  it("keeps the pre-1 Nov words only for recognising old automatic titles", () => {
    expect(LEGACY_LABEL).toEqual({ Reel: "Reel", Video: "Video" });
  });
});

describe("every name helper delegates to it (SPEC 1.3)", () => {
  it("the composer's kindLabel and kindNoun", () => {
    for (const k of ["Reel", "Video", "Photo"] as const) {
      expect(createKindLabel(k)).toBe(kindLabel(k));
      expect(createKindNoun(k)).toBe(kindNoun(k));
    }
    expect(createKindLabel("Post")).toBe("Post");
    expect(createKindNoun("Photo", 3)).toBe("3 photos");
  });

  it("the upload feedback's plurals (the rate nudge)", () => {
    expect(uploadKindPlural("Reel")).toBe("videos");
    expect(uploadKindPlural("Video")).toBe("reels");
    expect(uploadKindPlural("Photo")).toBe("photos");
  });

  it("the delete words and Post options' header", () => {
    expect(postNoun({ type: "Reel" })).toBe("video");
    expect(postNoun({ type: "Video" })).toBe("reel");
    expect(postNoun({ type: "Photo", slideCount: 4 })).toBe("post");
    expect(postNoun({ type: "Write" })).toBe("post");
    expect(postKind({ type: "Reel" })).toBe("Video");
    expect(postKind({ type: "Video" })).toBe("Reel");
  });

  it("the profile tile", () => {
    expect(tileKind({ type: "Reel" })).toBe("Video");
    expect(tileKind({ type: "Video" })).toBe("Reel");
    expect(tileKind({ type: "Photo", slideCount: 2 })).toBe("Post");
    expect(postKindOf({ type: "Photo", slideCount: 1 })).toBe("Photo");
  });

  it("Collabs' deliverable lines, type names and rate card rows", () => {
    expect(
      deliverablesLine({ reel: { count: 1, unit_rate: 1 }, photo: { count: 2, unit_rate: 1 } }),
    ).toBe("2 Photos · 1 Video");
    expect(deliverablesLine({ video: { count: 3, unit_rate: 1 } })).toBe("3 Reels");
    expect(
      deliverablesSentence({ reel: { count: 1, unit_rate: 1 }, video: { count: 2, unit_rate: 1 } }),
    ).toBe("1 video and 2 reels");
    expect(typeName("reel")).toBe("Video");
    expect(typeName("video")).toBe("Reel");
    // Stored order (photo, reel, video, post), each key's own label: prices stay on their keys.
    expect(RATE_FIELDS).toEqual([
      ["photo", "Photo"],
      ["reel", "Video"],
      ["video", "Reel"],
      ["post", "Post"],
    ]);
    expect(RATE_FIELDS.map(([k]) => ratePlace(k))).toEqual([
      "Home feed",
      "Home feed",
      "Reels tab",
      "Home feed",
    ]);
  });
});

describe("postPath", () => {
  it("opens a Reels-tab post (stored Video) on /reels, anything else over Home", () => {
    expect(REELS_PATH).toBe("/reels");
    expect(postPath({ type: "Video", id: "p1" })).toBe("/reels?p=p1");
    expect(postPath({ type: "Reel", id: "p2" })).toBe("/?p=p2");
    expect(postPath({ type: "Photo", id: "p3" })).toBe("/?p=p3");
  });
});

describe("displayTitle (SPEC 1.3.1)", () => {
  const amina = { display_name: "Amina Wanjiru" };

  it("shows an exact automatic title of a video kind in today's words", () => {
    expect(displayTitle({ type: "Reel", title: "Reel by Amina Wanjiru", creator: amina })).toBe(
      "Video by Amina Wanjiru",
    );
    expect(displayTitle({ type: "Video", title: "Video by Amina Wanjiru", creator: amina })).toBe(
      "Reel by Amina Wanjiru",
    );
    expect(displayTitle({ type: "Reel", title: "Reel on SokoSauti", creator: null })).toBe(
      "Video on SokoSauti",
    );
    expect(displayTitle({ type: "Video", title: "Video on SokoSauti" })).toBe("Reel on SokoSauti");
    // A title made after 1 Nov already has today's word and stays.
    expect(displayTitle({ type: "Reel", title: "Video by Amina Wanjiru", creator: amina })).toBe(
      "Video by Amina Wanjiru",
    );
  });

  it("keeps a caption line, a photo's title and a title whose creator was renamed", () => {
    expect(displayTitle({ type: "Reel", title: "Reel by the lake", creator: amina })).toBe(
      "Reel by the lake",
    );
    expect(displayTitle({ type: "Photo", title: "Reel by Amina Wanjiru", creator: amina })).toBe(
      "Reel by Amina Wanjiru",
    );
    expect(
      displayTitle({ type: "Reel", title: "Reel by Amina", creator: { display_name: "Amina W." } }),
    ).toBe("Reel by Amina");
    expect(displayTitle({ type: "Write", title: "Sunday market", creator: amina })).toBe(
      "Sunday market",
    );
  });
});

describe("what Collabs shows of a delivery", () => {
  const bd = { reel: { count: 1, unit_rate: 500 }, photo: { count: 2, unit_rate: 100 } };

  it("shows SokoSauti's machine line as the breakdown's words and keeps the brand's direction", () => {
    expect(whatToDeliverText("2 × photo, 1 × reel\nShoot at golden hour.", bd)).toBe(
      "2 Photos · 1 Video\nShoot at golden hour.",
    );
    expect(whatToDeliverText("1 × reel", { reel: { count: 1, unit_rate: 1 } })).toBe("1 Video");
    expect(whatToDeliverText("A reel by the pool, please", bd)).toBe("A reel by the pool, please");
    expect(whatToDeliverText("  ", bd)).toBeNull();
    expect(whatToDeliverText(null, bd)).toBeNull();
  });

  it("recognises a machine line written before Story was retired, and never shows its stored keys", () => {
    // MCP book_creator wrote "1 × story" into the line before 25 Oct 2026; 0023 left it. The
    // model drops a `story` breakdown key, so the words come from the four formats only.
    expect(
      whatToDeliverText("1 × reel, 1 × story\n\nShow the mango loaf", {
        reel: { count: 1, unit_rate: 500 },
      }),
    ).toBe("1 Video\nShow the mango loaf");
    expect(whatToDeliverText("1 × story, 2 × photo", { photo: { count: 2, unit_rate: 100 } })).toBe(
      "2 Photos",
    );
    // A line naming only the retired Story leaves the brand's direction.
    expect(whatToDeliverText("1 × story\nBehind the counter", {})).toBe("Behind the counter");
    // An unknown word is not a machine line: the text is shown as written.
    expect(whatToDeliverText("1 × tweet", bd)).toBe("1 × tweet");
  });

  it("names a delivered item by its title in today's words, else its format, never the raw key", () => {
    expect(deliverableName({ title: "Reel by Amina", content_type: "reel" }, "Amina")).toBe(
      "Video by Amina",
    );
    expect(deliverableName({ title: "Sunset reel", content_type: "reel" })).toBe("Sunset reel");
    expect(deliverableName({ title: null, content_type: "reel" })).toBe("Video");
    expect(deliverableName({ title: "", content_type: "video" })).toBe("Reel");
    expect(deliverableName({ title: null, content_type: null })).toBe("Deliverable");
    expect(deliverableName({ title: null, content_type: "story" })).toBe("Deliverable");
  });
});

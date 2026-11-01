// Each copy key that names a kind or a place says today's word (reels-rename SPEC 10, 11.2): a key
// named for stored Reel (a Home video) says "video" and never "reel"; one named for stored Video
// (the Reels tab) says "reel" and never "video"; a place key names its place. In English and in
// the Swahili drafts. Keys keep their stored names (`title.reel` is the title of a stored Reel).
import { describe, expect, it } from "vitest";
import { createCopy } from "../../src/components/create/copy";
import { uploadCopy } from "../../src/components/upload/copy";
import { postsCopy } from "../../src/components/posts/copy";

type Table = { en: Record<string, string>; sw?: Record<string, string | undefined> };
const MODULES: Record<"create" | "upload" | "posts", Table> = {
  create: createCopy as Table,
  upload: uploadCopy as Table,
  posts: postsCopy as Table,
};

const REEL = /\breels?\b/i;
const VIDEO = /\bvideos?\b/i;

/** Keys that name a kind: stored Reel says "video", stored Video says "reel". */
const KIND_KEYS: Array<[keyof typeof MODULES, string, "Reel" | "Video"]> = [
  ["create", "launcher.record.sub", "Reel"],
  ["create", "title.reel", "Reel"],
  ["create", "title.video", "Video"],
  ["create", "post.reel", "Reel"],
  ["create", "post.video", "Video"],
  ["create", "type.reel", "Reel"],
  ["create", "type.video", "Video"],
  ["create", "note.videoWhole", "Reel"],
  ["create", "note.videoWholeWide", "Reel"],
  ["create", "note.reelCrop.legacy", "Reel"],
  ["create", "note.videoLandscape", "Video"],
  ["upload", "just.video", "Video"],
  ["upload", "live.sub.video", "Video"],
  ["posts", "card.full.a11y", "Reel"],
  ["posts", "reels.empty.title", "Video"],
  ["posts", "reels.empty.following", "Video"],
  ["posts", "reels.loading", "Video"],
  ["posts", "report.thisReel", "Video"],
];

/** Keys that name a place: Home, or the Reels tab (never the old "Videos" tab). */
const PLACE_KEYS: Array<[keyof typeof MODULES, string, "home" | "reels"]> = [
  ["create", "stage.dest.home", "home"],
  ["create", "type.reel.sub", "home"],
  ["create", "stage.dest.videos", "reels"],
  ["create", "type.video.sub", "reels"],
  ["create", "preview.videosView", "reels"],
  ["create", "preview.videosView.a11y", "reels"],
  ["posts", "delete.body.videos", "reels"],
  ["posts", "videos.h1", "reels"],
];

function texts(mod: keyof typeof MODULES, key: string): Array<[string, string]> {
  const out: Array<[string, string]> = [["en", MODULES[mod].en[key]!]];
  const sw = MODULES[mod].sw?.[key];
  if (sw) out.push(["sw", sw]);
  return out;
}

describe("copy keys that name a kind", () => {
  it.each(KIND_KEYS)("%s %s (stored %s) says today's word", (mod, key, stored) => {
    expect(MODULES[mod].en[key], `${mod} ${key}`).toBeDefined();
    for (const [lang, text] of texts(mod, key)) {
      const [want, never] = stored === "Reel" ? [VIDEO, REEL] : [REEL, VIDEO];
      expect(text, `${lang} ${key}`).toMatch(want);
      expect(text, `${lang} ${key}`).not.toMatch(never);
    }
  });

  it("every renamed line has a Swahili draft", () => {
    const missing = KIND_KEYS.filter(([mod, key]) => !MODULES[mod].sw?.[key]).map(
      ([mod, key]) => `${mod} ${key}`,
    );
    expect(missing).toEqual([]);
  });
});

describe("the 90-second cap's lines are gone (owner, 1 Nov 2026)", () => {
  it("no over-90 note, no disabled Reel row, no length in the mismatch card", () => {
    expect("note.overReel" in createCopy.en).toBe(false);
    expect("type.reel.disabled" in createCopy.en).toBe(false);
    expect(createCopy.en["type.reel.sub"]).toBe("Home feed · any length");
    expect(createCopy.en["mismatch.body.reel"]).toBe("Choose a video.");
    expect(createCopy.en["mismatch.body.video"]).toBe("Choose a video.");
    const all = Object.values(MODULES).flatMap((m) => Object.values(m.en));
    expect(all.filter((text) => /\b90 ?(s|seconds)\b|1:30/.test(text))).toEqual([]);
  });
});

describe("copy keys that name a place", () => {
  it.each(PLACE_KEYS)("%s %s names %s", (mod, key, place) => {
    for (const [lang, text] of texts(mod, key)) {
      if (place === "reels") {
        expect(text, `${lang} ${key}`).toMatch(/\bReels\b/);
        expect(text, `${lang} ${key}`).not.toMatch(/\bVideos\b/);
      } else {
        expect(text, `${lang} ${key}`).toMatch(/\bHome\b/);
      }
    }
  });

  it("no English line calls the tab Videos any more", () => {
    const all = Object.values(MODULES).flatMap((m) => Object.entries(m.en));
    expect(all.filter(([, text]) => /\bVideos (tab|view|feed)\b|\bin Videos\b/.test(text))).toEqual(
      [],
    );
  });
});

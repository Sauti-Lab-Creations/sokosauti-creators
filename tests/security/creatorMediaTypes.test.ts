import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CREATOR_MEDIA_TYPES, uploadType } from "@/lib/media/uploadType";

// creator-media is public: migration 0030 limits it to photo and video types, so nobody can store
// an HTML or SVG page there and serve it from our storage address. Every upload must send one of
// those types, including a file whose browser gave none.
const file = readFileSync("drizzle/migrations/0030_creator_media_types.sql", "utf8");
// The statements only (the header explains the HTML and SVG it keeps out).
const sql = file
  .split(/\r?\n/)
  .filter((l) => !l.trimStart().startsWith("--"))
  .join(" ");

describe("creator-media types", () => {
  it("the migration's list is CREATOR_MEDIA_TYPES, with no SVG or HTML", () => {
    const listed = [...sql.matchAll(/'((?:image|video)\/[a-z0-9.+-]+)'/g)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...CREATOR_MEDIA_TYPES].sort());
    expect(sql).not.toMatch(/svg|html|xml|javascript/i);
    expect(sql).toContain("WHERE id = 'creator-media';");
  });

  it("keeps the browser's type when it gave one", () => {
    expect(uploadType({ name: "a.jpg", type: "image/jpeg" })).toBe("image/jpeg");
  });

  it("types a blank file from its extension, inside the bucket's list", () => {
    for (const [name, type] of [
      ["IMG_0001.HEIC", "image/heic"],
      ["clip.MOV", "video/quicktime"],
      ["photo.jpeg", "image/jpeg"],
      ["v.m4v", "video/x-m4v"],
    ] as const) {
      expect(uploadType({ name, type: "" })).toBe(type);
      expect(CREATOR_MEDIA_TYPES).toContain(type);
    }
  });

  it("every extension an upload path allows has a type the bucket accepts", () => {
    // The allow-lists of the story, settings and legacy post uploads (none of them may outgrow the bucket).
    const exts = ["jpg", "jpeg", "png", "gif", "webp", "heic", "mp4", "webm", "mov", "m4v"];
    for (const ext of exts) {
      expect(CREATOR_MEDIA_TYPES, ext).toContain(uploadType({ name: `f.${ext}`, type: "" }));
    }
  });

  it("every upload to creator-media from the browser goes through uploadType or a sniffed type", () => {
    for (const f of ["src/components/chat/StoryRail.tsx", "src/routes/settings.tsx", "src/components/CreatePostSheet.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("contentType: uploadType(");
      expect(src, f).not.toMatch(/contentType:\s*(file|f)\.type\b/);
    }
  });
});

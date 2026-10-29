// The phone and the server agree on what a post is: every createPost input the create flow builds
// (src/lib/create/postFields.ts) passes the server's CreateSchema (src/lib/posts.functions.ts)
// unchanged, and every delivery it builds (src/lib/upload/deliver.ts) passes publishDeliverable's
// PublishSchema. A field the phone sends but the schema refuses would fail every post of that shape.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import type { Draft } from "../../src/components/create/types";
import { newPostInput, type UploadedPaths } from "../../src/lib/create/postFields";
import { PublishSchema } from "../../src/lib/collab.shared";
import { CreateSchema } from "../../src/lib/posts.functions";
import { MAX_LOCATION_LENGTH, MAX_TITLE_LENGTH } from "../../src/lib/posts.shared";
import { deliverablePayload } from "../../src/lib/upload/deliver";
import { collab, draft, photo, video } from "./fixtures";

const UID = "00000000-0000-4000-8000-0000000000aa";
const VIDEO_PATHS: UploadedPaths = {
  cover: `${UID}/1700000000000-ab12c-cover.jpg`,
  media: `${UID}/1700000000000-de34f-media.mp4`,
  slides: [],
};
const slidePaths = (n: number): UploadedPaths => {
  const slides = Array.from({ length: n }, (_, i) => `${UID}/1700000000000-s${i}xyz-slide.jpg`);
  return { cover: slides[0]!, media: null, slides };
};

/** The input as the server parses it: nothing the phone sends is dropped or refused. */
function parsesUnchanged(d: Draft, paths: UploadedPaths, name: string | null = "Amina Wanjiru") {
  const sent = newPostInput(d, paths, name);
  const parsed = CreateSchema.parse(sent);
  expect(parsed).toEqual(sent);
  return parsed;
}

describe("newPostInput → CreateSchema", () => {
  it("a Reel, a Video, one photo and a carousel all parse unchanged, with the draft's id", () => {
    const reel = draft({ kind: "Reel", media: [video()], caption: "Market day", topic: "Food" });
    expect(parsesUnchanged(reel, VIDEO_PATHS).id).toBe(reel.id);
    parsesUnchanged(draft({ kind: "Video", media: [video({ duration: 300 })] }), VIDEO_PATHS);
    parsesUnchanged(draft({ kind: "Photo", media: [photo()] }), slidePaths(1));
    const ten = Array.from({ length: 10 }, () => photo());
    expect(
      parsesUnchanged(draft({ kind: "Photo", media: ten }), slidePaths(10)).slides,
    ).toHaveLength(10);
  });

  it("every topic files under an industry the schema takes, Gaming and none included", () => {
    for (const topic of ["Comedy", "Fitness", "Education", "Business", "Gaming", null]) {
      parsesUnchanged(draft({ topic }), slidePaths(1));
    }
  });

  it("the paid label and a booking's brand parse", () => {
    parsesUnchanged(draft({ paid: { on: true, brand: "Kiosk" } }), slidePaths(1));
    const booked = draft({ kind: "Reel", media: [video()], collab: collab(), contentType: "reel" });
    expect(parsesUnchanged(booked, VIDEO_PATHS).collab_brand).toBe("Safaricom");
  });

  it("the automatic title parses for any caption, emoji and no name included", () => {
    const emoji = parsesUnchanged(draft({ caption: "🔥".repeat(150) }), slidePaths(1));
    expect(emoji.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    parsesUnchanged(draft({ caption: "" }), slidePaths(1), null);
    parsesUnchanged(draft({ caption: "" }), slidePaths(1), "  ");
  });

  it("with LOCATION_ENABLED on, a long location is cut to what the column takes", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      LOCATION_ENABLED: true,
    }));
    const fields = await import("../../src/lib/create/postFields");
    const { CreateSchema: schema } = await import("../../src/lib/posts.functions");
    const sent = fields.newPostInput(draft({ location: "🏙️".repeat(40) }), slidePaths(1), "A");
    const parsed = schema.parse(sent);
    expect(parsed.location).toBe(sent.location);
    expect(parsed.location!.length).toBeLessThanOrEqual(MAX_LOCATION_LENGTH);
    vi.doUnmock("@/components/create/flags");
  });
});

describe("deliverablePayload → PublishSchema", () => {
  const publicUrl = (path: string) =>
    `https://example.supabase.co/storage/v1/object/public/creator-media/${path}`;

  it("a Reel and a photo delivery parse", () => {
    for (const [kind, paths] of [
      ["Reel", { cover: VIDEO_PATHS.cover, media: VIDEO_PATHS.media, slides: [] }],
      ["Photo", { cover: undefined, media: undefined, slides: slidePaths(3).slides }],
    ] as const) {
      const payload = deliverablePayload(
        {
          collab: collab({ contentType: kind === "Reel" ? "reel" : "photo" }),
          contentType: null,
          kind,
          paths: { ...paths, slides: [...paths.slides] },
          title: "Reel by Amina Wanjiru",
          caption: "Fresh from the market",
        },
        publicUrl,
      );
      expect(PublishSchema.parse(payload)).toEqual(payload);
    }
  });
});

// Edit caption on the phone (create-v3 3.7) and the surfaces that read migration 0025's columns:
// where the caption starts, when Save is on, the words for each refusal, the caches and surfaces
// after a save (patchPost, postEdited, withPatch), the Video tile's length, and the stored size and
// "Edited" mark: on since 3 Nov 2026, and all off while the MEDIA_SHAPE_ENABLED kill switch is.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import {
  captionChanged,
  captionErrorLine,
  lockedBrand,
  startingCaption,
} from "../../src/components/posts/captionEdit";
import { postEdited, postPatch, withPatch } from "../../src/components/posts/postActions";
import { optionRows, patchPost, targetFromTile } from "../../src/components/posts/postOptions";
import type { OwnerBooking } from "../../src/lib/booked-posts.server";

const BRAND = { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null };
const booking: OwnerBooking = {
  campaignCode: "SS-66666666",
  bookingId: "66666666-7777-4888-8999-000000000000",
  brand: BRAND,
  contentType: "reel",
  bookingState: "open",
  deliveryStatus: "delivered",
  reviewStatus: "pending_review",
  deliveredAt: "2026-11-03T09:00:00Z",
  reviewedAt: null,
  paidAt: null,
  endsAt: null,
};

afterEach(() => {
  vi.doUnmock("@/components/create/flags");
  vi.resetModules();
});

describe("where the caption starts, and Save", () => {
  it("is the target's own when it is the stored caption, else the server's", () => {
    expect(startingCaption({ caption: "Feed caption", captionExact: true }, undefined)).toBe(
      "Feed caption",
    );
    expect(startingCaption({ caption: "A title", captionExact: false }, undefined)).toBeNull();
    expect(startingCaption({ caption: "A title", captionExact: false }, "Stored")).toBe("Stored");
    expect(startingCaption({ caption: "Old", captionExact: true }, "Fresher")).toBe("Fresher");
  });

  it("a grid tile from myPosts carries the stored caption; a public profile's only its title", () => {
    const row = {
      id: "p1",
      type: "Reel",
      title: "Title line",
      cover_url: "c.jpg",
      created_at: "2026-11-03T09:00:00Z",
      collab_brand: null,
    };
    expect(targetFromTile({ ...row, caption: "Title line\nmore" }, "amina")).toMatchObject({
      caption: "Title line\nmore",
      captionExact: true,
    });
    expect(targetFromTile(row, "amina")).toMatchObject({
      caption: "Title line",
      captionExact: false,
    });
  });

  it("Save turns on once the words change; an empty caption counts", () => {
    expect(captionChanged("a", "a")).toBe(false);
    expect(captionChanged("a", "a ")).toBe(true);
    expect(captionChanged("a", "")).toBe(true);
    expect(captionChanged(null, "a")).toBe(false);
    expect(captionChanged("a", null)).toBe(false);
  });
});

describe("what a refused save says", () => {
  it("each code has its line; a link is the field's own, and gone closes the sheet", () => {
    expect(captionErrorLine("offline", "x")).toBe("You're offline. Connect to save your caption.");
    expect(captionErrorLine("booked_post_locked", "@kilimofresh")).toBe(
      "Captions of paid partnership posts can't change while @kilimofresh's booking is open.",
    );
    expect(captionErrorLine("account_suspended", "x")).toBe(
      "Your account is restricted, so captions can't be changed right now.",
    );
    expect(captionErrorLine("not_authorized", "x")).toBe("This post isn't yours to edit.");
    expect(captionErrorLine("failed", "x")).toBe(
      "Couldn't save your caption. Check your connection and try again.",
    );
    expect(captionErrorLine("links", "x")).toBeNull();
    expect(captionErrorLine("gone", "x")).toBeNull();
  });

  it("a locked caption names the booking's brand, else the label's, else 'the brand'", () => {
    expect(lockedBrand({ paid: null }, booking)).toBe("@kilimofresh");
    expect(
      lockedBrand(
        {
          paid: {
            kind: "booked",
            brand: { username: null, name: "Kilimo Fresh Ltd", handle: null },
            since: "",
          },
        },
        null,
      ),
    ).toBe("Kilimo Fresh Ltd");
    expect(lockedBrand({ paid: null }, null)).toBe("the brand");
  });

  it("Post options offers Edit caption, locked while a booking is open, and offline", () => {
    const rows = (b: OwnerBooking | null, online = true) =>
      optionRows({ booking: b, online, captionEdit: true }).find((r) => r.id === "editCaption");
    expect(rows(null)).toEqual({
      id: "editCaption",
      label: "Edit caption",
      subtitle: null,
      disabled: false,
    });
    expect(rows(booking)).toMatchObject({
      disabled: true,
      subtitle: "Locked while @kilimofresh's booking is open",
    });
    expect(rows({ ...booking, bookingState: "refunded" })?.disabled).toBe(false);
    expect(rows(null, false)).toMatchObject({ disabled: true, subtitle: "You're offline" });
    expect(
      optionRows({ booking: null, online: true, captionEdit: false }).map((r) => r.id),
    ).not.toContain("editCaption");
  });
});

describe("after a save", () => {
  const patch = { caption: "New words", title: "New words" };

  it("patchPost edits the post in a list, a feed page, a profile and one post, and nothing else", () => {
    const list = [
      { id: "a", caption: "x" },
      { id: "b", caption: "y" },
    ];
    expect(patchPost(list, "b", patch)).toEqual([
      { id: "a", caption: "x" },
      { id: "b", ...patch },
    ]);
    expect(patchPost(list, "zz", patch)).toBe(list);
    const page = { posts: list, next: 2 };
    expect(patchPost(page, "a", patch)).toEqual({
      posts: [{ id: "a", ...patch }, list[1]],
      next: 2,
    });
    const profile = { handle: "amina", posts_list: [{ id: "a", title: "x" }] };
    expect(patchPost(profile, "a", patch).posts_list[0]).toEqual({ id: "a", ...patch });
    expect(patchPost({ id: "a", caption: "x", likes: 3 }, "a", patch)).toEqual({
      id: "a",
      likes: 3,
      ...patch,
    });
    expect(patchPost(null, "a", patch)).toBeNull();
  });

  it("withPatch puts the new words over a held post, and an edit time only when there is one", () => {
    const post = {
      id: "a",
      caption: "old",
      title: "old",
      caption_edited_at: "2026-11-01T00:00:00Z",
    };
    expect(withPatch(post, undefined)).toBe(post);
    expect(withPatch(post, patch)).toEqual({ ...post, ...patch });
    expect(
      withPatch(post, { ...patch, caption_edited_at: "2026-11-03T00:00:00Z" }).caption_edited_at,
    ).toBe("2026-11-03T00:00:00Z");
  });

  it("postEdited keeps an earlier edit time when a later save answers none", () => {
    postEdited("p-edit", { ...patch, caption_edited_at: "2026-11-03T00:00:00Z" });
    postEdited("p-edit", { caption: "Again", title: "Again" });
    expect(postPatch("p-edit")).toEqual({
      caption: "Again",
      title: "Again",
      caption_edited_at: "2026-11-03T00:00:00Z",
    });
    expect(withPatch({ id: "p-edit", caption: "", title: "" }, postPatch("p-edit"))).toEqual({
      id: "p-edit",
      caption: "Again",
      title: "Again",
      caption_edited_at: "2026-11-03T00:00:00Z",
    });
    expect(postPatch("never-edited")).toBeUndefined();
  });
});

describe("migration 0025's columns on the phone", () => {
  const video = { type: "Video", media_width: 1920, media_height: 1080, duration_ms: 724_000 };

  it("are ignored while MEDIA_SHAPE_ENABLED is off (the kill switch)", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      MEDIA_SHAPE_ENABLED: false,
    }));
    const shape = await import("../../src/lib/media/storedShape");
    const labels = await import("../../src/components/posts/tileLabels");
    expect(shape.storedSize(video)).toBeNull();
    expect(shape.storedRatio(video)).toBeNull();
    expect(shape.storedSeconds(video)).toBeNull();
    expect(shape.captionEdited({ caption_edited_at: "2026-11-03T00:00:00Z" })).toBe(false);
    expect(labels.tileLength(video)).toBeNull();
  });

  it("size boxes, give video and reel tiles their length and show Edited once it is on", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      MEDIA_SHAPE_ENABLED: true,
    }));
    const shape = await import("../../src/lib/media/storedShape");
    const labels = await import("../../src/components/posts/tileLabels");
    expect(shape.storedSize(video)).toEqual({ w: 1920, h: 1080 });
    expect(shape.storedRatio(video)).toBeCloseTo(16 / 9);
    expect(shape.storedSeconds(video)).toBe(724);
    expect(shape.storedSize({ media_width: null, media_height: null })).toBeNull();
    expect(shape.storedSize({ media_width: 0, media_height: 10 })).toBeNull();
    expect(shape.captionEdited({ caption_edited_at: "2026-11-03T00:00:00Z" })).toBe(true);
    expect(shape.captionEdited({ caption_edited_at: null })).toBe(false);
    expect(labels.tileLength(video)).toBe("12:04");
    expect(labels.tileLength({ type: "Video", duration_ms: 47_400 })).toBe("0:47");
    expect(labels.tileLength({ type: "Video", duration_ms: 3_723_000 })).toBe("1:02:03");
    // Both video kinds (stored Reel on Home, stored Video in the Reels tab) may be any length.
    expect(labels.tileLength({ type: "Reel", duration_ms: 41_000 })).toBe("0:41");
    expect(labels.tileLength({ type: "Photo", duration_ms: 41_000 })).toBeNull();
    expect(labels.tileLength({ type: "Video", duration_ms: null })).toBeNull();
  });
});

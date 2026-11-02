// Post options' logic (create-v3 3.2, 3.5; src/components/posts/postOptions.ts): the rows for each
// kind of post, the header's status line, the post's link, which posts are yours, and the cached
// lists after a delete. No row ever sells anything.
import { describe, expect, it } from "vitest";

import type { OwnerBooking } from "../../src/lib/booked-posts.server";
import {
  bookingStatus,
  dropPost,
  optionRows,
  optionsHeader,
  ownsPost,
  postDate,
  postLink,
  targetFromTile,
} from "../../src/components/posts/postOptions";

const booking = (over: Partial<OwnerBooking> = {}): OwnerBooking => ({
  campaignCode: "SS-66666666",
  bookingId: "66666666-7777-4888-8999-000000000000",
  brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
  contentType: "reel",
  bookingState: "open",
  deliveryStatus: "delivered",
  reviewStatus: "pending_review",
  deliveredAt: "2026-11-03T09:00:00Z",
  reviewedAt: null,
  paidAt: null,
  endsAt: "2026-11-30T23:59:59Z",
  ...over,
});
const BOOKED = {
  kind: "booked" as const,
  brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
  since: "2026-11-03T09:00:00Z",
};
const rows = (b: OwnerBooking | null | undefined, online = true, captionEdit = false) =>
  optionRows({ booking: b, online, captionEdit }).map((r) =>
    [r.id, r.subtitle, r.disabled].filter((x) => x !== null && x !== false).join(" | "),
  );

describe("Post options' rows", () => {
  it("a plain post: Share, Copy link, Delete", () => {
    expect(rows(null)).toEqual(["share", "copy", "delete"]);
    // Offline: Share and Copy link still work.
    expect(rows(null, false)).toEqual(["share", "copy", "delete"]);
  });

  it("a booked post before approval: Open in Collabs, and Delete withdraws it", () => {
    expect(rows(booking())).toEqual([
      "share",
      "copy",
      "collabs",
      "delete | Also withdraws it from @kilimofresh's booking",
    ]);
    expect(rows(booking({ reviewStatus: "revision_requested" }))[3]).toBe(
      "delete | Also withdraws it from @kilimofresh's booking",
    );
  });

  it("after approval, what the brand can still do (licence v2); a paid booking or one never sent says nothing more", () => {
    for (const reviewStatus of ["approved", "launched"] as const) {
      expect(rows(booking({ reviewStatus }))[3]).toBe(
        "delete | @kilimofresh approved it, so it still counts for the booking",
      );
      expect(rows(booking({ reviewStatus, adLicence: { months: 12, paid: true } }))[3]).toBe(
        "delete | @kilimofresh can still run the version they approved as their own ad",
      );
    }
    expect(rows(booking({ bookingState: "paid" }))[3]).toBe("delete");
    expect(rows(booking({ deliveryStatus: "unsent", reviewStatus: "none" }))[3]).toBe("delete");
  });

  it("a refunded or cancelled booking, or a Brand deal: no Collabs row", () => {
    for (const bookingState of ["refunded", "cancelled"] as const) {
      expect(rows(booking({ bookingState }))).toEqual(["share", "copy", "delete"]);
    }
  });

  it("Edit caption only with CAPTION_EDIT: locked while a booking is open or paid, and offline", () => {
    expect(rows(null).some((r) => r.startsWith("editCaption"))).toBe(false);
    expect(rows(null, true, true)).toContain("editCaption");
    expect(rows(null, false, true)).toContain("editCaption | You're offline | true");
    for (const bookingState of ["open", "paid"] as const) {
      expect(rows(booking({ bookingState }), true, true)).toContain(
        "editCaption | Locked while @kilimofresh's booking is open | true",
      );
    }
  });

  it("never sells anything: no boost, promote, upgrade or price, whatever the post", () => {
    for (const b of [null, booking(), booking({ reviewStatus: "approved" })]) {
      for (const captionEdit of [false, true]) {
        for (const r of optionRows({ booking: b, online: true, captionEdit })) {
          expect(`${r.label} ${r.subtitle ?? ""}`).not.toMatch(
            /boost|promot|upgrade|premium|buy|price|KES|\$/i,
          );
        }
      }
    }
  });

  it("only the creator of the post gets them; everyone else keeps Report", () => {
    expect(ownsPost("me", "me")).toBe(true);
    expect(ownsPost("me", "them")).toBe(false);
    expect(ownsPost(null, "me")).toBe(false);
    expect(ownsPost(undefined, undefined)).toBe(false);
  });
});

describe("the header", () => {
  const target = {
    type: "Reel",
    slideCount: 0,
    createdAt: "2026-11-03T09:00:00Z",
    caption: "\nMatatu art tour\nsecond line",
    paid: null,
  };

  it("names the kind and the day, then the booking's status (AD-SPEC 2.4 wording)", () => {
    // Stored Reel is a Home "Video" since 1 Nov 2026.
    expect(optionsHeader(target, null).line1).toBe("Video · Posted 3 Nov");
    expect(optionsHeader({ ...target, type: "Video" }, null).line1).toBe("Reel · Posted 3 Nov");
    expect(optionsHeader({ ...target, type: "Photo", slideCount: 4 }, null).line1).toBe(
      "Post · Posted 3 Nov",
    );
    expect(bookingStatus(booking())).toBe("Waiting for @kilimofresh to approve");
    expect(bookingStatus(booking({ deliveryStatus: "pending", reviewStatus: "none" }))).toBe(
      "Not sent to @kilimofresh yet",
    );
    expect(bookingStatus(booking({ reviewStatus: "revision_requested" }))).toBe(
      "@kilimofresh asked for changes",
    );
    expect(
      bookingStatus(booking({ reviewStatus: "approved", reviewedAt: "2026-11-05T10:00:00Z" })),
    ).toBe("Approved by @kilimofresh · 5 Nov");
    expect(bookingStatus(booking({ reviewStatus: "approved" }))).toBe("Approved by @kilimofresh");
    expect(bookingStatus(booking({ bookingState: "paid", paidAt: "2026-11-06T10:00:00Z" }))).toBe(
      "Paid · 6 Nov",
    );
    expect(bookingStatus(booking({ bookingState: "refunded" }))).toBeNull();
    expect(bookingStatus(booking({ reviewStatus: "withdrawn" }))).toBeNull();
    expect(bookingStatus(null)).toBeNull();
  });

  it("else the Brand deal, else the caption's first line, else No caption", () => {
    expect(optionsHeader(target, booking()).line2).toBe("Waiting for @kilimofresh to approve");
    expect(optionsHeader({ ...target, paid: { kind: "deal", brand: "Tusker" } }, null).line2).toBe(
      "Brand deal · Tusker",
    );
    expect(optionsHeader(target, null).line2).toBe("Matatu art tour");
    expect(optionsHeader({ ...target, caption: "  " }, null).line2).toBe("No caption");
    // A booked label whose booking isn't known yet: the caption until it is.
    expect(optionsHeader({ ...target, paid: BOOKED }, undefined).line2).toBe("Matatu art tour");
  });
});

describe("the post's link and the grid's posts", () => {
  it("a reel (stored Video) opens on Reels, anything else over Home", () => {
    expect(postLink("https://creators.sokosauti.com", { id: "p1", type: "Video" })).toBe(
      "https://creators.sokosauti.com/reels?p=p1",
    );
    expect(postLink("https://creators.sokosauti.com", { id: "p1", type: "Reel" })).toBe(
      "https://creators.sokosauti.com/?p=p1",
    );
    expect(postDate("2026-11-03T09:00:00Z")).toBe("3 Nov");
    expect(postDate("nope")).toBe("");
  });

  it("a grid tile carries its booking when the grid has one; a public row's brand is a deal", () => {
    const tile = {
      id: "p1",
      type: "Photo",
      title: "Plate",
      cover_url: "u/c.jpg",
      created_at: "2026-11-03T09:00:00Z",
      collab_brand: null,
      paid: BOOKED,
      slideCount: 3,
      booking: booking(),
    };
    expect(targetFromTile(tile, "amina")).toMatchObject({
      id: "p1",
      slideCount: 3,
      caption: "Plate",
      paid: BOOKED,
      booking: booking(),
      handle: "amina",
    });
    const { paid: _paid, booking: _booking, ...publicRow } = tile;
    const t = targetFromTile({ ...publicRow, collab_brand: " Tusker " }, "amina");
    expect(t.paid).toEqual({ kind: "deal", brand: "Tusker" });
    expect("booking" in t).toBe(false);
  });
});

describe("the cached lists after a delete (3.5 item 1)", () => {
  const a = { id: "a" };
  const b = { id: "b" };
  it("drops the post from a list, a feed page and a single post; anything else stays", () => {
    expect(dropPost([a, b], "a")).toEqual([b]);
    const list = [a, b];
    expect(dropPost(list, "z")).toBe(list);
    expect(dropPost({ posts: [a, b], unavailable: false }, "b")).toEqual({
      posts: [a],
      unavailable: false,
    });
    const page = { posts: [a], unavailable: false };
    expect(dropPost(page, "z")).toBe(page);
    expect(dropPost(a, "a")).toBeNull();
    expect(dropPost(a, "b")).toBe(a);
    expect(dropPost(undefined, "a")).toBeUndefined();
    expect(dropPost({ profile: {}, postCount: 3 }, "a")).toEqual({ profile: {}, postCount: 3 });
  });
});

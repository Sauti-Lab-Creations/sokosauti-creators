// Post options and the Delete sheet as they first draw (create-v3 3.2, 3.3): the rows and header,
// the title by kind, the case's words with "You can't undo this.", what goes with the post, Keep
// below Delete, and a booked post checked with SokoSauti before Delete is offered.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { DeletePostSheet } from "../../src/components/posts/DeletePostSheet";
import { EditCaptionSheet } from "../../src/components/posts/EditCaptionSheet";
import { PostOptionsSheet } from "../../src/components/posts/PostOptionsSheet";
import type { PostTarget } from "../../src/components/posts/postOptions";
import type { OwnerBooking } from "../../src/lib/booked-posts.server";

const render = (node: ReactNode) =>
  renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>)
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"');

/** The visible text, in order. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const BOOKED = {
  kind: "booked" as const,
  brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
  since: "2026-11-03T09:00:00Z",
};
const booking: OwnerBooking = {
  campaignCode: "SS-66666666",
  bookingId: "66666666-7777-4888-8999-000000000000",
  brand: BOOKED.brand,
  contentType: "reel",
  bookingState: "open",
  deliveryStatus: "delivered",
  reviewStatus: "pending_review",
  deliveredAt: "2026-11-03T09:00:00Z",
  reviewedAt: null,
  paidAt: null,
  endsAt: "2026-11-30T23:59:59Z",
};
const target = (over: Partial<PostTarget> = {}): PostTarget => ({
  id: "44444444-4444-4444-8444-444444444444",
  type: "Photo",
  slideCount: 0,
  caption: "Fresh from the farm",
  createdAt: "2026-11-03T09:00:00Z",
  coverUrl: "https://x.supabase.co/storage/v1/object/public/creator-media/u/1-cover.jpg",
  paid: null,
  likes: 12,
  comments: 1,
  handle: "amina",
  ...over,
});
const noop = () => {};

// The Delete sheet reads the clock: a booking past its last day gets other words, and a last day in
// another year is written with its year. Each test starts a week after the posts went up, while the
// booking (to 30 Nov 2026) is open, so the fixtures don't age.
const NOW = new Date("2026-11-10T09:00:00Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
beforeEach(() => {
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

describe("Post options", () => {
  it("a plain post: its kind and day, the caption, Share, Copy link and Delete", () => {
    const html = render(
      <PostOptionsSheet open target={target()} lowTier={false} onClose={noop} onAction={noop} />,
    );
    expect(html).toContain('role="dialog"');
    // Edit caption (v3b, CAPTION_EDIT) sits between Copy link and Delete.
    expect(text(html)).toBe(
      "Photo · Posted 3 Nov Fresh from the farm Share Copy link Edit caption Delete",
    );
    expect(html).toContain('aria-label="Close"');
    // The cover as a small Storage thumbnail.
    expect(html).toContain("/storage/v1/render/image/public/creator-media/u/1-cover.jpg?width=120");
    expect(html).not.toMatch(/boost|promot|upgrade/i);
  });

  it("a booked post from the grid: its status, Open in Collabs, and what Delete does", () => {
    const html = render(
      <PostOptionsSheet
        open
        target={target({ type: "Reel", paid: BOOKED, booking })}
        lowTier={false}
        onClose={noop}
        onAction={noop}
      />,
    );
    expect(text(html)).toBe(
      "Video · Posted 3 Nov Waiting for @kilimofresh to approve Share Copy link Edit caption Locked while @kilimofresh's booking is open Open in Collabs Delete Also withdraws it from @kilimofresh's booking",
    );
    // The locked row dims its icon and label only; the reason under it keeps full contrast
    // (muted-foreground on popover is 6.3:1; dimmed to 60 % it was 3.0:1).
    const locked = html.match(/<button[^>]*aria-disabled="true"[^>]*>([\s\S]*?)<\/button>/);
    expect(locked).not.toBeNull();
    expect(locked![0].match(/<button[^>]*>/)![0]).not.toContain("opacity-60");
    expect(locked![1]).toMatch(/<svg[^>]*opacity-60/);
    expect(locked![1]).toMatch(/<span class="[^"]*opacity-60[^"]*">Edit caption<\/span>/);
    expect(locked![1]).toMatch(
      /<span class="block text-\[12px\] leading-4 text-muted-foreground">Locked while/,
    );
  });
});

describe("the Delete sheet", () => {
  it("a plain photo: the title, the words, what goes with it, Delete above Keep", () => {
    const html = render(<DeletePostSheet open target={target()} lowTier={false} onClose={noop} />);
    expect(html).toContain('role="alertdialog"');
    expect(text(html)).toBe(
      "Delete this photo? It'll be removed from your profile, Home and search, with its likes and comments. You can't undo this. 12 likes 1 comment Delete Keep",
    );
    expect(html).not.toContain('disabled=""');
  });

  it("a carousel with a Brand deal and no likes yet", () => {
    const html = render(
      <DeletePostSheet
        open
        target={target({
          slideCount: 3,
          paid: { kind: "deal", brand: "Tusker" },
          likes: 0,
          comments: 0,
        })}
        lowTier={false}
        onClose={noop}
      />,
    );
    expect(text(html)).toBe(
      "Delete this post? All 3 photos will be removed from your profile, Home and search, with their likes and comments. Its “Brand deal · Tusker” label goes with it. You can't undo this. Delete Keep",
    );
  });

  it("a booked post is checked with SokoSauti first (phase 1b): Delete waits for the answer", () => {
    for (const t of [
      target({ type: "Reel", paid: BOOKED, booking }),
      // From Home: the booking comes with getPostManageInfo.
      target({ type: "Reel", paid: BOOKED }),
    ]) {
      const html = render(<DeletePostSheet open target={t} lowTier={false} onClose={noop} />);
      expect(text(html)).toContain("Delete this video? Checking this post with @kilimofresh…");
      expect(html).toContain('aria-busy="true"');
      expect(html).toMatch(/<button type="button" disabled=""[^>]*>Delete<\/button>/);
    }
  });

  it("a booked post once SokoSauti answered: licence v2's words (C3), approved and sent back", () => {
    const support = { username: "support", name: "SokoSauti Support", handle: "support" };
    const ian = (over: Partial<OwnerBooking>) => {
      const b: OwnerBooking = {
        ...booking,
        brand: support,
        adLicence: { months: 12, paid: false },
        ...over,
      };
      const t = target({
        type: "Reel",
        paid: { kind: "booked", brand: support, since: "2026-10-30T16:35:00Z" },
        booking: b,
        handle: "iam_ian",
        likes: 0,
        comments: 0,
      });
      // The check with SokoSauti as the sheet opens (myPostBooking) has answered.
      const qc = new QueryClient();
      qc.setQueryData(["my-post-booking", t.id], { booking: b, fresh: true });
      return text(
        renderToStaticMarkup(
          <QueryClientProvider client={qc}>
            <DeletePostSheet open target={t} lowTier={false} onClose={noop} />
          </QueryClientProvider>,
        ),
      ).replace(/&#x27;/g, "'");
    };
    expect(ian({ reviewStatus: "approved" })).toBe(
      "Delete this video? Your post and its “@support × @iam_ian” label come down. @support already approved it, so its photo or video is kept for them, and they can still run it as their own ad on SokoSauti Creators for 12 months from your payout or their approval, whichever is later, without adding your username. You can't undo this. Delete Keep",
    );
    expect(ian({ reviewStatus: "revision_requested" })).toBe(
      "Delete this video? @support asked for changes. You don't have to delete this video: you can post your changes as a new post. Deleting it withdraws it from the booking. You can deliver a new one by 30 Nov. If you don't, @support gets back the whole payment for this booking. You can't undo this. Delete Keep",
    );
    // The same sheet a second after the booking's last day: nothing new can be delivered.
    vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
    expect(ian({ reviewStatus: "revision_requested" })).toBe(
      "Delete this video? @support asked for changes. Deleting it withdraws it from the booking. The booking has ended, so you can't deliver a new one. If nothing else you sent counts for it, @support gets its money back. You can't undo this. Delete Keep",
    );
  });

  it("a Reel (stored Video) says the Reels tab", () => {
    const html = render(
      <DeletePostSheet open target={target({ type: "Video" })} lowTier={false} onClose={noop} />,
    );
    expect(text(html)).toContain(
      "Delete this reel? It'll be removed from your profile, the Reels tab and search, with its likes and comments.",
    );
  });
});

describe("Edit caption (3.7)", () => {
  it("opens on the stored caption: Back, the title, Save (off until the words change), the post, @ and #", () => {
    const html = render(
      <EditCaptionSheet
        open
        target={target({ captionExact: true })}
        lowTier={false}
        onClose={noop}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(text(html)).toContain("Edit caption Save Photo · Posted 3 Nov");
    expect(html).toContain('aria-label="Back"');
    expect(html).toMatch(/aria-disabled="true"[^>]*>(<[^>]+>)*Save/);
    expect(html).toContain(">Fresh from the farm</textarea>");
    expect(html).toContain('aria-label="Insert @ mention"');
    expect(html).toContain('aria-label="Insert hashtag"');
    expect(html).not.toMatch(/boost|promot|upgrade/i);
  });

  it("a public profile's tile (its title only) waits for the stored caption", () => {
    const html = render(
      <EditCaptionSheet
        open
        target={target({ captionExact: false })}
        lowTier={false}
        onClose={noop}
      />,
    );
    expect(html).not.toContain("<textarea");
    expect(html).toContain('aria-busy="true"');
  });
});

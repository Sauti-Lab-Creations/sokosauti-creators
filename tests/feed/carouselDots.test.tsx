// A Home carousel's dots sit in FeedPost's action row, between Share and Save, as Instagram's do
// (home-fit review): a row of their own under the card made a 4:5 carousel 20 px taller than a
// photo's card, so on a 360x718 phone (a 360x800 Android in the TWA with 3-button navigation) its
// action row ran under the dock where a photo's fit. FeedPost is rendered to static markup with its
// data hooks and its ContentCard faked; the post sheet keeps its own dots row (tests/posts/viewerFit).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { FeedPost as FeedPostData } from "../../src/lib/posts.functions";
import { CarouselDots } from "../../src/components/posts/CarouselIndicator";
import { ACTION_ROW_DOTS, dotWindow } from "../../src/components/posts/dotWindow";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));
vi.mock("@tanstack/react-query", () => ({
  useMutation: () => ({ mutate: () => {} }),
  useQueryClient: () => ({ invalidateQueries: () => {} }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { error: () => {} }) }));
vi.mock("@/lib/posts.functions", () => ({
  toggleLike: () => {},
  toggleSave: () => {},
  toggleSubscribe: () => {},
}));
vi.mock("@/lib/creator-profile.functions", () => ({ toggleFollow: () => {} }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: null, loading: false }) }));
vi.mock("@/hooks/use-my-interactions", () => ({
  useMyInteractions: () => ({
    likedPostIds: new Set(),
    followingIds: new Set(),
    savedPostIds: new Set(),
    subscribedCreatorIds: new Set(),
  }),
  useInvalidateMyInteractions: () => () => {},
}));
vi.mock("@/hooks/use-notifications", () => ({
  publishPostMetricsRefresh: async () => {},
  usePostMetrics: (_id: string, m: unknown) => m,
}));
vi.mock("@/lib/feed-taste", () => ({ noteAttention: () => {}, SIGNAL: {} }));
const cardProps: Array<Record<string, unknown>> = [];
vi.mock("../../src/components/ContentCard", () => ({
  ContentCard: (props: Record<string, unknown>) => {
    cardProps.push(props);
    return createElement("div", { "data-card": "" });
  },
}));
vi.mock("../../src/components/CommentsPanel", () => ({ CommentsPanel: () => null }));
vi.mock("../../src/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

const { FeedPost } = await import("../../src/components/FeedPost");

const slides = (n: number) =>
  Array.from({ length: n }, (_, i) => `https://cdn.test/u/1-slide-${i + 1}.jpg`);

function post(over: Partial<FeedPostData> = {}): FeedPostData {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    type: "Photo",
    title: "",
    caption: "First Post",
    category: null,
    industry: null,
    is_hd: false,
    views: 0,
    cover_url: "https://cdn.test/u/1-slide-1.jpg",
    media_url: null,
    trailer_url: null,
    slides: slides(5),
    collab_brand: null,
    location: null,
    video_normalized: true,
    created_at: new Date().toISOString(),
    creator: {
      id: "22222222-2222-4222-8222-222222222222",
      handle: "dali_kisha",
      display_name: "Kisha Dali",
      avatar_url: null,
      verified: false,
    },
    likes: 0,
    comments: 0,
    subscribers: 0,
    ...over,
  };
}

const render = (p: FeedPostData) => renderToStaticMarkup(createElement(FeedPost, { post: p }));

/** The action row: the one div after the media holding the Like button. */
const actionRow = (html: string) => {
  const start = html.indexOf('<div class="flex items-center gap-1 px-2 pt-1">');
  const end = html.indexOf('<div class="px-4 pb-4">');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, end);
};

describe("Home: a carousel's dots in the action row, never a row of their own", () => {
  it("draws them between Share and Save, the first dot on, and nothing between the card and the row", () => {
    cardProps.length = 0;
    const html = render(post());
    const row = actionRow(html);
    const dots = row.indexOf('data-carousel-dots="actions"');
    expect(dots).toBeGreaterThan(row.indexOf('aria-label="Share"'));
    expect(dots).toBeLessThan(row.indexOf('aria-label="Save"'));
    // The card is followed straight by its action row: no dots row under the media.
    expect(html).toMatch(
      /<div data-card=""><\/div><\/div><div class="flex items-center gap-1 px-2 pt-1">/,
    );
    expect(html.match(/data-carousel-dots/g)).toHaveLength(1);
    // The dots take the spacer's place, centred in it; they may shrink but never push Save out.
    expect(row).toContain('<div class="flex min-w-0 flex-1 justify-center overflow-hidden">');
    expect(row).not.toContain('<div class="flex-1"></div>');
    const on = row.match(/data-dot="on"/g);
    expect(on).toHaveLength(1);
    expect(row.match(/data-dot="/g)).toHaveLength(5);
    expect(row).not.toContain("h-5");
    // FeedPost hears which photo is on screen.
    expect(typeof cardProps[0]?.onSlide).toBe("function");
  });

  it("a single photo, a video or a one-photo post: the plain spacer, no dots", () => {
    for (const p of [
      post({ slides: [] }),
      post({ slides: slides(1) }),
      post({ type: "Reel", slides: [], trailer_url: "https://cdn.test/v.mp4" }),
    ]) {
      const row = actionRow(render(p));
      expect(row).toContain('<div class="flex-1"></div>');
      expect(row).not.toContain("data-carousel-dots");
    }
  });

  it("ten photos: at most five dots in the row, so they fit beside the actions at 360 px", () => {
    const row = actionRow(render(post({ slides: slides(10) })));
    expect(row.match(/data-dot="/g)).toHaveLength(ACTION_ROW_DOTS);
    // Photo 1 on: the window starts at it, the last dot is smaller (more beyond it).
    expect([...row.matchAll(/data-dot="(\w+)"/g)].map((m) => m[1])).toEqual([
      "on",
      "off",
      "off",
      "off",
      "more",
    ]);
  });
});

describe("the dot window", () => {
  it("shows every dot when they fit", () => {
    expect(dotWindow(0, 5, 5)).toEqual({ start: 0, end: 5 });
    expect(dotWindow(1, 2, 5)).toEqual({ start: 0, end: 2 });
  });

  it("follows the photo, centred on it, held at either end, never leaving it out", () => {
    for (let count = 6; count <= 10; count++) {
      for (let i = 0; i < count; i++) {
        const { start, end } = dotWindow(i, count, 5);
        expect(end - start).toBe(5);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeLessThanOrEqual(count);
        expect(i).toBeGreaterThanOrEqual(start);
        expect(i).toBeLessThan(end);
      }
    }
    expect(dotWindow(0, 10, 5)).toEqual({ start: 0, end: 5 });
    expect(dotWindow(5, 10, 5)).toEqual({ start: 3, end: 8 });
    expect(dotWindow(9, 10, 5)).toEqual({ start: 5, end: 10 });
  });

  it("the photo's own dot is never the small 'more' dot", () => {
    for (let i = 0; i < 10; i++) {
      const html = renderToStaticMarkup(
        createElement(CarouselDots, { index: i, count: 10, inActions: true }),
      );
      const marks = [...html.matchAll(/data-dot="(\w+)"/g)].map((m) => m[1]);
      expect(
        marks.filter((m) => m === "on"),
        String(i),
      ).toHaveLength(1);
      expect(marks[0] === "more").toBe(i > 2);
      expect(marks[4] === "more").toBe(i < 7);
    }
  });

  it("the post sheet keeps its own 20 px row with every dot", () => {
    const html = renderToStaticMarkup(createElement(CarouselDots, { index: 3, count: 10 }));
    expect(html).toMatch(/^<div aria-hidden="true" data-carousel-dots="" class="[^"]*h-5[^"]*">/);
    expect(html.match(/data-dot="/g)).toHaveLength(10);
    expect(html).not.toContain('data-dot="more"');
  });
});

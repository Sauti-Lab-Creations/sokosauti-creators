// Viewers never cut a photo (owner, 30 Oct 2026): the post sheet shows every carousel slide whole,
// a GIF slide included (it used to be centre-cut to slide 1's box), rendered to static markup with
// its data hooks faked. The Home card and the sheet put a plain black matte behind a photo whose file
// isn't within 1 % of its box (frames.ts `viewFit`, tested in tests/media/frames.test.ts; owner,
// 1 Nov 2026: never a blur); that needs the file's loaded size, so the harness shots show it
// (reels-rename/after). The sheet's carousel has the counter and the dots under the photo.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import type { FeedPost } from "../../src/lib/posts.functions";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { error: () => {} }) }));
vi.mock("@/lib/posts.functions", () => ({
  toggleLike: () => {},
  toggleSave: () => {},
  toggleSubscribe: () => {},
  getPostMedia: async () => ({ media_url: null }),
  listComments: async () => [],
  addComment: async () => ({}),
  toggleCommentLike: async () => ({}),
  listPosts: async () => [],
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
vi.mock("@/hooks/use-watch-tracker", () => ({ useWatchTracker: () => {} }));
vi.mock("../../src/components/ContentCard", () => ({ ContentCard: () => null }));
vi.mock("../../src/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

const post = (over: Partial<FeedPost> = {}): FeedPost => ({
  id: "55555555-5555-4555-8555-555555555555",
  type: "Photo",
  title: "Low tide",
  caption: "",
  category: null,
  industry: null,
  is_hd: false,
  views: 3,
  cover_url: "https://cdn.test/u/1-cover.jpg",
  media_url: null,
  trailer_url: null,
  slides: ["https://cdn.test/u/1-cover.jpg", "https://cdn.test/u/1-slide-2.gif"],
  collab_brand: null,
  location: null,
  video_normalized: true,
  created_at: new Date().toISOString(),
  creator: {
    id: "22222222-2222-4222-8222-222222222222",
    handle: "amina",
    display_name: "Amina Wanjiru",
    avatar_url: null,
    verified: false,
  },
  likes: 0,
  comments: 0,
  subscribers: 0,
  ...over,
});

async function sheet(p: FeedPost, initialSlide?: number): Promise<string> {
  const { PostDetailSheet } = await import("../../src/components/PostDetailSheet");
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(PostDetailSheet, { post: p, onClose: () => {}, initialSlide }),
    ),
  );
}

/** The class of the <img> whose alt is `alt`. */
const imgClass = (html: string, alt: string) =>
  new RegExp(`<img[^>]*alt="${alt}"[^>]*class="([^"]*)"`).exec(html)?.[1] ??
  new RegExp(`<img[^>]*class="([^"]*)"[^>]*alt="${alt}"`).exec(html)?.[1];

describe("the post sheet never cuts a photo", () => {
  it("shows a GIF slide whole, as it shows a JPEG slide", async () => {
    const html = await sheet(post());
    expect(imgClass(html, "Low tide 1")).toContain("object-contain");
    expect(imgClass(html, "Low tide 2")).toContain("object-contain");
    expect(imgClass(html, "Low tide 2")).not.toContain("object-cover");
  });

  it("shows a single photo whole", async () => {
    const html = await sheet(post({ slides: [] }));
    expect(imgClass(html, "Low tide")).toContain("object-contain");
  });
});

describe("the post sheet's carousel (reels-rename 5.2)", () => {
  it("shows 1/2 over the photo and the dots in their own row under it, no blurred copy", async () => {
    const html = await sheet(post());
    expect(html).toContain('<span aria-hidden="true">1/2</span>');
    expect(html).toContain('<span class="sr-only">Photo 1 of 2</span>');
    expect(html).toMatch(/<div aria-hidden="true" data-carousel-dots="" class="[^"]*h-5[^"]*">/);
    expect(html).not.toMatch(/blur-2xl|bg-white\/55|<img[^>]*aria-hidden="true"/);
    // The dots come after the media box, never over the photo.
    expect(html.indexOf("data-carousel-dots")).toBeGreaterThan(html.indexOf('alt="Low tide 2"'));
  });

  it("a single photo has neither", async () => {
    const html = await sheet(post({ slides: [] }));
    expect(html).not.toContain("data-carousel-dots");
    expect(html).not.toContain("Photo 1 of");
    expect(html).not.toContain("data-slide-nav");
  });

  const three = [
    "https://cdn.test/u/1-cover.jpg",
    "https://cdn.test/u/1-slide-2.jpg",
    "https://cdn.test/u/1-slide-3.jpg",
  ];

  it("opens at the photo Home's card showed (a tap on slide 3 shows photo 3 whole)", async () => {
    const html = await sheet(post({ slides: three }), 2);
    expect(html).toContain('<span aria-hidden="true">3/3</span>');
    expect(html).toContain('<span class="sr-only">Photo 3 of 3</span>');
    expect(html).toContain("transform:translateX(-200%)");
    // Out of range or none: photo 1 or the last.
    expect(await sheet(post({ slides: three }))).toContain(">1/3<");
    expect(await sheet(post({ slides: three }), 9)).toContain(">3/3<");
    expect(await sheet(post({ slides: three }), -1)).toContain(">1/3<");
  });

  it("has previous and next buttons for the keyboard, a mouse and TalkBack, not drawn on touch", async () => {
    const first = await sheet(post({ slides: three }));
    const nav = (html: string, which: string) =>
      new RegExp(`<button type="button" data-slide-nav="${which}"[^>]*>`).exec(html)?.[0] ?? "";
    expect(nav(first, "prev")).toContain('aria-label="Previous photo"');
    expect(nav(first, "next")).toContain('aria-label="Next photo"');
    // At photo 1 there is no previous one; at the last no next one.
    expect(nav(first, "prev")).toContain('aria-disabled="true"');
    expect(nav(first, "next")).not.toContain("aria-disabled=");
    const last = await sheet(post({ slides: three }), 2);
    expect(nav(last, "next")).toContain('aria-disabled="true"');
    expect(nav(last, "prev")).not.toContain("aria-disabled=");
    // Hidden from sight until focused or under a mouse; in the accessibility tree always.
    for (const which of ["prev", "next"]) {
      const cls = /class="([^"]*)"/.exec(nav(first, which))?.[1] ?? "";
      expect(cls.split(" ")[0]).toBe("sr-only");
      expect(cls).toContain("focus-visible:not-sr-only");
      expect(cls).toContain("pointer-fine:not-sr-only");
      expect(cls).not.toMatch(/(^| )(hidden|invisible|pointer-coarse:)/);
    }
    // Left and Right move it too, from the media box (the buttons are inside it).
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      new URL("../../src/components/PostDetailSheet.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("onKeyDown={hasSlides ? onSlideKey : undefined}");
    expect(src).toMatch(/e\.key !== "ArrowLeft" && e\.key !== "ArrowRight"/);
  });
});

describe("the post sheet's video player (reels-rename 4)", () => {
  it("has native controls, no download, speed or cast, and no mute button of its own", async () => {
    const html = await sheet(
      post({ type: "Reel", slides: [], trailer_url: "https://cdn.test/u/1-trailer.mp4" }),
    );
    const video = /<video[^>]*>/.exec(html)?.[0] ?? "";
    expect(video).toContain("controls");
    expect(video).toContain('controlsList="nodownload noplaybackrate noremoteplayback"');
    expect(video).toContain("disablePictureInPicture");
    expect(html).not.toContain('aria-label="Unmute"');
    expect(html).not.toContain('aria-label="Mute"');
  });
});

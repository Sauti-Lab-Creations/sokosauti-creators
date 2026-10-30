// Viewers never cut a photo (owner, 30 Oct 2026): the post sheet shows every carousel slide whole,
// a GIF slide included (it used to be centre-cut to slide 1's box), rendered to static markup with
// its data hooks faked. The Home card and the sheet put a soft fill behind a photo whose file isn't
// within 1 % of its box (frames.ts `viewFit`, tested in tests/media/frames.test.ts); that needs the
// file's loaded size, so the harness shots show it (no-crop/after).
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

async function sheet(p: FeedPost): Promise<string> {
  const { PostDetailSheet } = await import("../../src/components/PostDetailSheet");
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(PostDetailSheet, { post: p, onClose: () => {} }),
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

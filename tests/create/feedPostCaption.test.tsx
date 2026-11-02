// The feed shows a post's caption, never its hidden title (src/lib/feed-caption.ts): FeedPost
// rendered to static markup with its data hooks and children faked. A Write post still shows its
// title, which is its text. The location line shows after the handle only once LOCATION_ENABLED is
// on (migration 0020).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FeedPost as FeedPostData } from "../../src/lib/posts.functions";
import { feedCaption } from "../../src/lib/feed-caption";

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
vi.mock("../../src/components/ContentCard", () => ({
  ContentCard: () => createElement("div", { "data-card": "" }),
}));
vi.mock("../../src/components/CommentsPanel", () => ({ CommentsPanel: () => null }));
vi.mock("../../src/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

function post(over: Partial<FeedPostData> = {}): FeedPostData {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    type: "Reel",
    title: "Reel by Amina Wanjiru",
    caption: "",
    category: null,
    industry: null,
    is_hd: false,
    views: 3,
    cover_url: "https://cdn.test/cover.jpg",
    media_url: null,
    trailer_url: null,
    slides: [],
    collab_brand: null,
    location: null,
    video_normalized: false,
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
  };
}

async function render(p: FeedPostData): Promise<string> {
  const { FeedPost } = await import("../../src/components/FeedPost");
  return renderToStaticMarkup(createElement(FeedPost, { post: p }));
}

afterEach(() => {
  vi.doUnmock("@/components/create/flags");
  vi.resetModules();
});

describe("feedCaption", () => {
  it("is the caption, trimmed", () => {
    expect(feedCaption({ type: "Photo", caption: "  Sunday market  ", title: "x" })).toBe(
      "Sunday market",
    );
  });

  it("is empty for a post without a caption, never its title", () => {
    for (const type of ["Reel", "Video", "Photo"]) {
      expect(feedCaption({ type, caption: "", title: `${type} by Amina Wanjiru` })).toBe("");
      expect(feedCaption({ type, caption: "   ", title: "First line" })).toBe("");
      expect(feedCaption({ type, caption: null, title: "First line" })).toBe("");
    }
  });

  it("falls back to the title only for a Write post", () => {
    expect(feedCaption({ type: "Write", caption: "", title: "Notes from Kisumu" })).toBe(
      "Notes from Kisumu",
    );
    expect(feedCaption({ type: "Write", caption: "Body", title: "Notes" })).toBe("Body");
  });
});

describe("the Reels tab", () => {
  it("shows the same caption-only text under a reel", () => {
    const videos = readFileSync(
      new URL("../../src/components/reels/ReelsPage.tsx", import.meta.url),
      "utf8",
    );
    // The overlays live in VideoSlideChrome (create-v3 1.5), which shows the caption it is given.
    expect(videos).toContain("caption={feedCaption(post)}");
    expect(videos).not.toMatch(/post\.caption && post\.caption\.trim\(\)\) \|\| post\.title/);
    const chrome = readFileSync(
      new URL("../../src/components/videos/VideoSlideChrome.tsx", import.meta.url),
      "utf8",
    );
    expect(chrome).toContain("body={caption}");
  });
});

describe("FeedPost", () => {
  it("shows no title under a post with an empty caption", async () => {
    const html = await render(post());
    expect(html).not.toContain("Reel by Amina Wanjiru");
    expect(html).not.toContain(">more<");
  });

  it("shows the caption when there is one", async () => {
    const html = await render(post({ caption: "Matatu art tour" }));
    expect(html).toContain("Matatu art tour");
    expect(html).not.toContain("Reel by Amina Wanjiru");
  });

  it("still shows a Write post's title", async () => {
    const html = await render(post({ type: "Write", title: "Notes from Kisumu" }));
    expect(html).toContain("Notes from Kisumu");
  });

  it("hides the location while LOCATION_ENABLED is off", async () => {
    const html = await render(post({ location: "Nairobi" }));
    expect(html).not.toContain("Nairobi");
  });

  it("shows · {location} after the handle once LOCATION_ENABLED is on, and only when set", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      LOCATION_ENABLED: true,
    }));
    const html = await render(post({ location: "Nairobi", collab_brand: "Safaricom" }));
    // The creator's own brand text is a Brand deal (src/lib/paidLabel.ts), after the location.
    expect(html).toMatch(
      /@amina<\/button><span[^>]*>·<\/span><span[^>]*>Nairobi<\/span><span[^>]*>·<\/span><button[^>]*>Brand deal · Safaricom<\/button>/,
    );
    expect(await render(post({ location: null }))).not.toContain(">·</span>");
  });
});

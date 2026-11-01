// The Reels tab's layout (reels-rename SPEC 7 and 11.10; owner, 1 Nov 2026: full screen, edge to
// edge, organized, each reel at its own shape). The numbers (`reelLayout`) are pinned in
// tests/media/frames.test.ts; here: the page above the dock, the solid dock, the chrome in each
// layout (overlay rail, stacked row with Report or More), Full screen only for a wide reel where
// the browser can, and the empty and loading words. Rendered to static markup with data hooks
// faked; Chromium shots of every shape are in reels-rename/after (R01-R11, C05).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeedPost } from "../../src/lib/posts.functions";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  posts: [] as unknown[],
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));
vi.mock("@tanstack/react-query", () => ({
  useSuspenseQuery: () => ({ data: { posts: state.posts, unavailable: false } }),
  useMutation: () => ({ mutate: () => {} }),
  useQueryClient: () => ({ invalidateQueries: () => {} }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("sonner", () => ({
  toast: Object.assign(() => {}, { error: () => {}, success: () => {} }),
}));
vi.mock("@/lib/posts.functions", () => ({
  toggleLike: () => {},
  toggleSubscribe: () => {},
}));
vi.mock("@/lib/postViews.functions", () => ({ recordPostView: async () => ({ views: 0 }) }));
vi.mock("@/lib/creator-profile.functions", () => ({ toggleFollow: () => {} }));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: state.user, loading: false }),
}));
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
vi.mock("@/hooks/use-watch-tracker", () => ({ useWatchTracker: () => ({ flush: () => {} }) }));
vi.mock("@/hooks/use-personal-feed", () => ({
  usePersonalFeed: (items: unknown[]) => ({ items, markReached: () => {} }),
}));
vi.mock("@/lib/feed-taste", () => ({
  noteAttention: () => {},
  noteImpression: () => {},
  SIGNAL: {},
}));
vi.mock("@/components/AppShell", () => ({
  BottomNav: ({ dark, solid }: { dark?: boolean; solid?: boolean }) =>
    createElement("nav", { "data-dark": String(!!dark), "data-solid": String(!!solid) }),
}));
vi.mock("@/components/CommentsPanel", () => ({ CommentsPanel: () => null }));
vi.mock("@/components/create/RootSnackbar", () => ({ RootSnackbar: () => null }));
vi.mock("@/components/create/shellUi", () => ({ useLowTier: () => false }));
vi.mock("@/components/posts/postActions", () => ({ openPostOptions: () => {} }));
vi.mock("@/components/posts/PostActionsHost", () => ({ PostActionsHost: () => null }));
vi.mock("@/components/report/ReportSheet", () => ({ ReportSheet: () => null }));
vi.mock("../../src/components/reels/watchQuery", () => ({ watchQuery: {} }));

const { ReelsPage } = await import("../../src/components/reels/ReelsPage");
const { REELS_PAGER_HEIGHT, slidePlace, captionRoom } =
  await import("../../src/components/reels/layout");
const { VideoSlideChrome } = await import("../../src/components/videos/VideoSlideChrome");
const { FULLSCREEN_BUTTON, focusBack, focusOpener, fullscreenSupported, offersFullscreen } =
  await import("../../src/components/reels/fullscreen");
const { REEL_INFO } = await import("../../src/lib/media/frames");

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const reel = (over: Partial<FeedPost> = {}): FeedPost => ({
  id: "v1000002-0000-4000-8000-000000000002",
  type: "Video",
  title: "Coffee run",
  caption: "Coffee run with the new single-origin from Nyeri",
  category: null,
  industry: null,
  is_hd: true,
  views: 1800,
  cover_url: "https://cdn.test/coffee.jpg",
  media_url: "https://cdn.test/coffee.mp4",
  trailer_url: "https://cdn.test/coffee.mp4",
  slides: [],
  collab_brand: null,
  video_normalized: true,
  created_at: new Date().toISOString(),
  creator: {
    id: "c2",
    handle: "diani_days",
    display_name: "Wanjiku Muthoni",
    avatar_url: null,
    verified: false,
  },
  likes: 214,
  comments: 18,
  subscribers: 0,
  ...over,
});

const chrome = (
  layout: "overlay" | "stacked" | undefined,
  over: Record<string, unknown> = {},
  post = reel(),
) =>
  renderToStaticMarkup(
    createElement(VideoSlideChrome, {
      layout,
      post,
      caption: post.caption,
      label: null,
      ratio: 16 / 9,
      metrics: { likes: post.likes, comments: post.comments, views: post.views },
      onOpenComments: () => {},
      captionExpanded: false,
      onToggleCaption: () => {},
      onMore: () => {},
      ...over,
    } as never),
  );

describe("the page sits above the dock", () => {
  it("ends the pager, and every slide, at the dock's top (--dock-h)", () => {
    expect(REELS_PAGER_HEIGHT).toBe("calc(100dvh - var(--dock-h, 65px))");
    state.posts = [reel()];
    const html = renderToStaticMarkup(createElement(ReelsPage, {}));
    expect(html).toContain("height:calc(100dvh - var(--dock-h, 65px))");
    // Slides take the pager's height, not the screen's.
    expect(html).not.toContain("h-[100dvh]");
    expect(html).toMatch(/<section class="[^"]*\bh-full\b/);
  });

  it("asks for the solid dock, and the dock draws it plain black with its hairline", () => {
    state.posts = [reel()];
    expect(renderToStaticMarkup(createElement(ReelsPage, {}))).toContain(
      'data-dark="true" data-solid="true"',
    );
    const shell = read("src/components/AppShell.tsx");
    const nav = shell.slice(shell.indexOf("export function BottomNav"));
    expect(nav).toMatch(/dark && solid\s*\?\s*"border-t border-white\/10 bg-black"/);
    expect(nav).toContain('"border-t border-white/10 bg-black/70 backdrop-blur-xl"');
  });

  it("gives the top bar 48 px controls", () => {
    state.posts = [reel()];
    const html = renderToStaticMarkup(createElement(ReelsPage, {}));
    expect(html).toContain('aria-label="Back"');
    expect(html.match(/h-12 w-12/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("calc(1.5rem + env(safe-area-inset-top, 0px))");
  });
});

describe("empty and loading", () => {
  it("says there are no reels yet", () => {
    state.posts = [];
    const html = renderToStaticMarkup(createElement(ReelsPage, {}));
    expect(html).toContain("No reels here yet");
    expect(html).toContain("Check back soon.");
  });

  it("says a reel is loading when it has no poster and isn't playing yet", () => {
    state.posts = [reel(), reel({ id: "v1000009-0000-4000-8000-000000000009", cover_url: "" })];
    expect(renderToStaticMarkup(createElement(ReelsPage, {}))).toContain("Loading reel…");
  });
});

describe("each reel's place comes from reelLayout", () => {
  const stage = { w: 360, h: 675, topBar: 72, info: REEL_INFO };

  it("is overlay for a 9:16 reel and stacked for a 16:9 one on a 360×740 phone", () => {
    expect(slidePlace(9 / 16, stage, null)?.layout).toBe("overlay");
    expect(slidePlace(16 / 9, stage, null)?.layout).toBe("stacked");
    // Before the shape is known: laid out at 9:16.
    expect(slidePlace(null, stage, null)?.layout).toBe("overlay");
    // Before the column is measured (the server's render): no place yet.
    expect(slidePlace(16 / 9, null, null)).toBeNull();
  });

  it("follows the text size: a larger budget turns a borderline reel to overlay", () => {
    // 3:4 on 412×915: 549 + 184 fits in the 778 px under the bar; at 130 % text (239 px) it doesn't.
    const tall = { w: 412, h: 850, topBar: 72, info: REEL_INFO };
    expect(slidePlace(3 / 4, tall, null)?.layout).toBe("stacked");
    expect(slidePlace(3 / 4, { ...tall, info: Math.round(REEL_INFO * 1.3) }, null)?.layout).toBe(
      "overlay",
    );
  });

  it("lets an opened caption scroll in what is left above the dock", () => {
    const place = slidePlace(1, stage, null)!;
    // 603 under the bar, 360 of reel, 164 for the rest of the block: 79 px of caption.
    expect(captionRoom(place, stage)).toBe(79);
  });
});

describe("the chrome in each layout", () => {
  it("overlay: the rail down the left with Report, the caption 16 px above the dock", () => {
    const html = chrome("overlay");
    expect(html).toMatch(/class="absolute left-1 z-20[^"]*bottom-36/);
    expect(html).toContain("bottom-4");
    expect(html).toMatch(/>Report<\/span><\/button><\/div>/);
    expect(html).toContain("bg-gradient-to-t");
    expect(html).not.toContain("data-reel-actions");
  });

  it("overlay: the rail names its actions as the stacked row does, and Views is not a button", () => {
    const rail = (html: string) => html.slice(html.search(/class="absolute left-1 z-20/));
    const overlay = rail(chrome("overlay"));
    // Not the bare counts ("214", "18", "1.8K") any more.
    expect(overlay).toContain('aria-label="Like, 214"');
    expect(overlay).toContain('aria-pressed="false"');
    expect(overlay).toContain('aria-label="Comments, 18"');
    expect(overlay).toMatch(/<span role="img" aria-label="1\.8K views"/);
    expect(overlay).not.toMatch(/<button[^>]*aria-label="1\.8K views"/);
    // The numbers still show under the icons.
    expect(overlay).toMatch(/>214<\/span>/);
    expect(overlay).toMatch(/>1\.8K<\/span>/);
    // The same names in both layouts.
    const names = (html: string) =>
      [...html.matchAll(/aria-label="((?:Like|Comments)[^"]*|[^"]* views)"/g)].map((m) => m[1]);
    const stacked = chrome("stacked");
    expect(names(overlay)).toEqual(names(stacked.slice(stacked.indexOf("data-reel-actions"))));
    expect(names(overlay)).toEqual(["Like, 214", "Comments, 18", "1.8K views"]);
  });

  it("before REELS_LAYOUT's offsets (layout unset): today's, from the screen's bottom", () => {
    const html = chrome(undefined);
    expect(html).toContain("bottom-52");
    expect(html).toContain("bottom-20");
  });

  it("stacked: creator row, caption, and one row of actions ending in Report; no gradient", () => {
    const html = chrome("stacked");
    expect(html).toContain('data-reel-info="live"');
    expect(html).not.toContain("bg-gradient-to-t");
    expect(html).not.toMatch(/left-1 z-20/);
    const row = html.slice(html.indexOf("data-reel-actions"));
    const names = [...row.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(names).toEqual(["Like, 214", "Comments, 18", "1.8K views", "Share", "Report"]);
    expect(html).toContain("Subscribe");
    expect(html).toContain("Follow @diani_days");
  });

  it("your own reel: More (Post options) where Report is, in both layouts; no follow or Subscribe", () => {
    state.user = { id: "c2" };
    try {
      for (const layout of ["overlay", "stacked"] as const) {
        const html = chrome(layout);
        expect(html, layout).toContain('aria-label="Post options"');
        expect(html, layout).not.toContain('aria-label="Report"');
        expect(html, layout).not.toContain(">Report<");
        expect(html, layout).not.toContain("Subscribe");
        expect(html, layout).not.toContain("Follow @diani_days");
      }
    } finally {
      state.user = null;
    }
  });

  it("Full screen only when the slide offers it (a wide reel where the browser can)", () => {
    expect(chrome("stacked")).not.toContain("data-reel-fullscreen");
    const wide = chrome("stacked", { onFullscreen: () => {} });
    expect(wide).toContain('aria-label="Watch this reel full screen"');
    expect(wide).toContain('title="Full screen"');
    // It ends the row.
    const row = wide.slice(wide.indexOf("data-reel-actions"));
    const names = [...row.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(names.at(-1)).toBe("Watch this reel full screen");
    // A wide reel drawn over (a short landscape screen) has it in the rail.
    const overlay = chrome("overlay", { onFullscreen: () => {} });
    expect(overlay).toContain('aria-label="Watch this reel full screen"');
    // Both carry the mark focus comes back to after full screen.
    expect(FULLSCREEN_BUTTON).toBe("data-reel-fullscreen");
    expect(wide).toMatch(/<button[^>]*data-reel-fullscreen="[^"]*"[^>]*>/);
    expect(overlay).toMatch(/<button[^>]*data-reel-fullscreen="[^"]*"[^>]*>/);
  });

  it("the composer's Reels view draws the same stacked block without actions", () => {
    const html = renderToStaticMarkup(
      createElement(VideoSlideChrome, {
        preview: true,
        layout: "stacked",
        post: reel(),
        caption: "",
        emptyCaption: "Your caption",
        label: null,
        ratio: 16 / 9,
        onFullscreen: () => {},
      } as never),
    );
    expect(html).toContain('data-reel-info="preview"');
    expect(html).toContain("Your caption");
    expect(html).not.toContain("<button");
  });
});

describe("full screen", () => {
  it("is offered for r ≥ 1.2 only, and only where the browser has the Fullscreen API", () => {
    const can = {
      fullscreenEnabled: true,
      documentElement: { requestFullscreen: () => Promise.resolve() },
    };
    expect(fullscreenSupported(can as never)).toBe(true);
    expect(fullscreenSupported({ ...can, fullscreenEnabled: false } as never)).toBe(false);
    expect(fullscreenSupported({ fullscreenEnabled: true, documentElement: {} } as never)).toBe(
      false,
    );
    expect(fullscreenSupported(undefined)).toBe(false);
    expect(offersFullscreen(true, true)).toBe(true);
    expect(offersFullscreen(true, false)).toBe(false);
    expect(offersFullscreen(false, true)).toBe(false);
  });

  it("puts the slide's media box full screen with only Exit and the sound, and comes back to it", () => {
    const page = read("src/components/reels/ReelsPage.tsx");
    expect(page).toContain("enterFullscreen(el)");
    expect(page).toContain('aria-label={t("reels.exitFullscreen.a11y")}');
    expect(page).toContain("unlockOrientation()");
    expect(page).toContain('scrollIntoView({ block: "start" })');
    const fs = read("src/components/reels/fullscreen.ts");
    expect(fs).toContain('requestFullscreen({ navigationUI: "hide" })');
    expect(fs).toContain('lock?.("landscape")');
  });

  it("moves focus to Exit on the way in and back to Full screen on the way out (WCAG 2.4.3)", () => {
    const page = read("src/components/reels/ReelsPage.tsx");
    // In: what had focus is kept, then Exit (drawn only in full screen) takes it.
    expect(page).toContain("openerRef.current = focusOpener();");
    expect(page).toContain("ref={exitRef}");
    expect(page).toMatch(/if \(full\) exitRef\.current\?\.focus\(\{ preventScroll: true \}\);/);
    // Out, by any path (Exit, Back, the system gesture): back to the slide's Full screen button.
    expect(page).toMatch(
      /scrollIntoView\(\{ block: "start" \}\);\s+focusBack\(openerRef\.current, ref\.current\);/,
    );
  });

  it("focusOpener keeps the focused button, never the page itself", () => {
    const button = { isConnected: true, focus: () => {} };
    const body = { isConnected: true, focus: () => {} };
    expect(focusOpener({ activeElement: button, body } as never)).toBe(button);
    expect(focusOpener({ activeElement: body, body } as never)).toBeNull();
    expect(focusOpener({ activeElement: null, body } as never)).toBeNull();
    expect(focusOpener(undefined)).toBeNull();
  });

  it("focusBack gives focus to the opener, or the slide's own Full screen button if it was redrawn", () => {
    const focused: string[] = [];
    const el = (name: string, isConnected = true) => ({
      isConnected,
      focus: (o?: FocusOptions) => focused.push(`${name}:${String(o?.preventScroll)}`),
    });
    const redrawn = el("row button");
    const slide = {
      querySelector: (s: string) => (s === "[data-reel-fullscreen]" ? redrawn : null),
    };
    expect(focusBack(el("opener"), slide)).not.toBeNull();
    // A turn to landscape and back redrew the row: the old button is gone.
    expect(focusBack(el("old", false), slide)).toBe(redrawn);
    // Nothing had focus (a tap that didn't focus): still the slide's button, not the page's top.
    expect(focusBack(null, slide)).toBe(redrawn);
    expect(focused).toEqual(["opener:true", "row button:true", "row button:true"]);
    expect(focusBack(null, { querySelector: () => null })).toBeNull();
  });
});

describe("the server's render (/reels is not behind sign-in)", () => {
  it("uses the overlay offsets from the dock's top before the column is measured", () => {
    // On the server, and on a cold first paint, the column isn't measured yet (`place` is null):
    // a tall reel's chrome must already sit where it will after hydration, not 64 px higher.
    state.posts = [reel({ caption: "A 9:16 reel" })];
    const html = renderToStaticMarkup(createElement(ReelsPage, {}));
    const rail = /class="absolute left-1 z-20[^"]*"/.exec(html)?.[0] ?? "";
    expect(rail).toContain("bottom-36");
    expect(rail).not.toContain("bottom-52");
    expect(html).toMatch(/class="absolute inset-x-0 z-20 px-3 pr-16[^"]*\bbottom-4\b/);
    expect(html).not.toMatch(/\bbottom-20\b/);
    // The media fills the slide until it is placed (contained, so nothing is cut).
    expect(html).toContain('data-reel-media="fill"');
  });
});

describe("motion", () => {
  it("settles a layout change in 120 ms, never with reduced motion or on the low tier", () => {
    const page = read("src/components/reels/ReelsPage.tsx");
    expect(page).toMatch(/duration-\[120ms\][^"]*motion-reduce:transition-none/);
    expect(page).toContain("settled && !lowTier && mediaBox && SETTLE");
  });
});

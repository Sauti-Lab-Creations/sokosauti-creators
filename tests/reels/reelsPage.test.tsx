// The Reels tab's layout (owner, 1 Nov 2026: "It should be like the rest ... the content fits well
// inside the phone screens ... the bottom navigation was not disappear as it should be when a user
// starts to scroll down just as in home feed"; reels-fix/SPEC.md 2, 3, 4, 8, 10). The numbers
// (`reelPlace`) are pinned in tests/media/frames.test.ts and the dock rule in reelsDock.test.ts;
// here: the page is the whole screen, the dock that hides like Home's, the server's first paint,
// one chrome for every reel (rail, caption block, scrim), Full screen on a wide reel's picture where
// the browser can, the composer's Reels view, and the empty and loading words. Rendered to static
// markup with data hooks faked; Chromium shots of every shape are in reels-fix/after.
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
  BottomNav: ({ dark, solid, hidden }: { dark?: boolean; solid?: boolean; hidden?: boolean }) =>
    createElement("nav", {
      "data-dark": String(!!dark),
      "data-solid": String(!!solid),
      "data-hidden": String(hidden),
    }),
}));
vi.mock("@/components/CommentsPanel", () => ({ CommentsPanel: () => null }));
vi.mock("@/components/create/RootSnackbar", () => ({ RootSnackbar: () => null }));
vi.mock("@/components/create/shellUi", () => ({ useLowTier: () => false }));
// usePatched (Edit caption, v3b) hands the post back as it is: no caption was edited here.
vi.mock("@/components/posts/postActions", () => ({
  openPostOptions: () => {},
  usePatched: <T,>(post: T) => post,
}));
vi.mock("@/components/posts/PostActionsHost", () => ({ PostActionsHost: () => null }));
vi.mock("@/components/report/ReportSheet", () => ({ ReportSheet: () => null }));
vi.mock("../../src/components/reels/watchQuery", () => ({ watchQuery: {} }));

const { ReelsPage } = await import("../../src/components/reels/ReelsPage");
const { REELS_DOCK, REELS_DOCK_AREA, REELS_LIFT_VAR } =
  await import("../../src/components/reels/layout");
const { REEL_DOCK_H } = await import("../../src/lib/media/frames");
const { ReelGradient, VideoSlideChrome } =
  await import("../../src/components/videos/VideoSlideChrome");
const { FULLSCREEN_BUTTON, focusBack, focusOpener, fullscreenSupported, offersFullscreen } =
  await import("../../src/components/reels/fullscreen");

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

const chrome = (over: Record<string, unknown> = {}, post = reel()) =>
  renderToStaticMarkup(
    createElement(VideoSlideChrome, {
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

const page = (posts: FeedPost[] = [reel()]) => {
  state.posts = posts;
  return renderToStaticMarkup(createElement(ReelsPage, {}));
};

/** The rail's markup: from `data-reel-rail` to the caption block. */
const railOf = (html: string) =>
  html.slice(html.indexOf("data-reel-rail"), html.indexOf("data-reel-caption"));
/** Every spoken name in the rail, in order (Share and Report are named by their visible text). */
const railNames = (html: string) =>
  [...railOf(html).matchAll(/aria-label="([^"]+)"|>(Share|Report)<\/span><\/button>/g)].map(
    (m) => m[1] ?? m[2],
  );

describe("the page is the whole screen", () => {
  it("makes the pager, and every slide, one screen tall (no --dock-h)", () => {
    const html = page();
    expect(html).toContain(
      'data-reels-pager="true" class="w-full snap-y snap-mandatory overflow-y-auto overscroll-none" style="height:100dvh"',
    );
    expect(html).not.toContain("--dock-h");
    expect(html).not.toContain("h-[100dvh]");
    expect(html).toMatch(/<section[^>]*class="relative flex h-full w-full snap-start snap-always/);
  });

  it("gives the top bar 48 px controls", () => {
    const html = page();
    expect(html).toContain('aria-label="Back"');
    expect(html.match(/h-12 w-12/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("calc(1.5rem + env(safe-area-inset-top, 0px))");
  });
});

describe("the dock hides like Home's", () => {
  it("asks for the dark solid dock, shown on the server's render", () => {
    expect(page()).toContain('data-dark="true" data-solid="true" data-hidden="false"');
  });

  it("slides it Home's way: 177 px down in 300 ms, none with reduced motion, reachable while hidden", () => {
    const shell = read("src/components/AppShell.tsx");
    const nav = shell.slice(shell.indexOf("export function BottomNav"));
    expect(nav).toContain("hidden = false");
    expect(nav).toContain('translateY(${hidden ? "calc(100% + 7rem)" : "0px"})');
    expect(nav).toContain(
      'className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] transition-transform duration-300 motion-reduce:transition-none"',
    );
    // Hidden, it stays in the tab order and the accessibility tree (IA-1): the page shows it as
    // soon as focus moves into it.
    expect(nav).not.toContain("inert");
    expect(nav).toContain('data-dock-hidden={hidden ? "" : undefined}');
    // The solid row, as before.
    expect(nav).toContain('data-dock={dark && solid ? "solid" : undefined}');
    expect(nav).toMatch(/dark && solid\s*\?\s*"border-t border-white\/10 bg-black"/);
    expect(nav).toContain('"border-t border-white/10 bg-black/70 backdrop-blur-xl"');
  });

  it("drives it from the pager with the dock rule, and moves focus to Back before it hides", () => {
    const src = read("src/components/reels/ReelsPage.tsx");
    expect(src).toContain("useReelsDock(");
    expect(src).toContain("slideArea(i, dock.rest)");
    expect(src).toContain("<BottomNav dark solid={LAYOUT_ON} hidden={LAYOUT_ON && !dock.shown} />");
    expect(src).toMatch(
      /if \(at && dockRef\.current\?\.contains\(at\)\) backRef\.current\?\.focus\(\{ preventScroll: true \}\);/,
    );
    // Focus moving into the hidden dock shows it over the reel at rest, laid out above it and
    // easing in the dock's time; a scrolling key's landing moves focus to the landed reel (IA-1).
    expect(src).toContain('<div ref={dockRef} className="contents" onFocus={showDockForFocus}>');
    expect(src).toContain("setEased(dock.rest.index);\n    dock.show();");
    expect(src).toContain("ease={eased === i && dock.rest.index === i}");
    expect(src).toContain(
      '"transition-[bottom] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"',
    );
    expect(src).toMatch(
      /if \(!pager \|\| !slide \|\| !at \|\| !pager\.contains\(at\) \|\| slide\.contains\(at\)\) return;/,
    );
    // Reels draws no compose +, and doesn't write Home's --dock-shift.
    expect(src).not.toContain("data-create-fab");
    expect(src).not.toContain("--dock-shift");
  });
});

describe("the server's render (/reels is not behind sign-in)", () => {
  it("is the first reel above the shown dock, every other on the whole screen, the chrome lifted", () => {
    const html = page([
      reel({ caption: "A 9:16 reel" }),
      reel({ id: "v1000003-0000-4000-8000-000000000003", caption: "The next one" }),
    ]);
    expect(html).toContain('data-reels-dock="shown"');
    expect(html).toContain("--reels-lift:calc(4rem + 1px)");
    expect([REELS_DOCK, REELS_DOCK_AREA, REELS_LIFT_VAR]).toEqual([
      "calc(4rem + 1px)",
      "calc(4rem + 1px + env(safe-area-inset-bottom, 0px))",
      "--reels-lift",
    ]);
    // The CSS dock is the height reelPlace models (frames.ts REEL_DOCK_H) at 16 px text.
    const [, rem, px] = /^calc\((\d+(?:\.\d+)?)rem \+ (\d+)px\)$/.exec(REELS_DOCK) ?? [];
    expect(Number(rem) * 16 + Number(px)).toBe(REEL_DOCK_H);
    const areas = [...html.matchAll(/data-reel-area="([^"]+)"/g)].map((m) => m[1]);
    expect(areas).toEqual(["above-dock", "full-screen"]);
    const boxes = [
      ...html.matchAll(/data-reel-area-box="true" class="[^"]*" style="([^"]+)"/g),
    ].map((m) => m[1]);
    expect(boxes[0]).toContain("bottom:calc(4rem + 1px + env(safe-area-inset-bottom, 0px))");
    expect(boxes[0]).toContain("container-type:size");
    expect(boxes[1]).toContain("bottom:0");
    // The media fills its area until its shape is known (contained, so nothing is cut).
    expect(html.match(/data-reel-media="fill"/g)?.length).toBe(2);
    expect(html).not.toContain('data-reel-media="framed"');
    // The chrome already sits lifted above the dock: nothing moves at hydration.
    expect(html).toContain("transform:translateY(calc(-1 * var(--reels-lift, 0px)))");
    // No offset from the slide's bottom (the scrim's own -bottom-4 aside).
    expect(html).not.toMatch(/[\s"]bottom-(4|20|36|52|60)\b/);
  });

  it("measures nothing before paint (no stage hook, no settle)", () => {
    const src = read("src/components/reels/ReelsPage.tsx");
    expect(src).not.toContain("useReelStage");
    expect(src).not.toContain("useLayoutEffect");
    expect(src).not.toContain("SETTLE");
    expect(src).not.toContain("duration-[120ms]");
  });
});

describe("each reel's box in its area", () => {
  it("takes the reel's shape once known, contained in the area by container units", () => {
    const src = read("src/components/reels/ReelsPage.tsx");
    expect(src).toContain('data-reel-media={framed ? "framed" : "fill"}');
    expect(src).toContain(
      "{ aspectRatio: String(ratio), width: `min(100cqw, ${ratio} * 100cqh)` }",
    );
    const box = src.slice(src.indexOf("data-reel-area-box"), src.indexOf("ref={mediaRef}"));
    expect(box).toContain('"absolute grid place-items-center",');
    expect(box).toContain("style={areaBox}");
    // The picture is drawn the same way in both: contained.
    expect(src.match(/absolute inset-0 h-full w-full bg-black object-contain/g)?.length).toBe(2);
    // Comments open: the panel ends above the shown dock or at the screen's bottom.
    expect(src).toContain(
      "paddingBottom: `calc(var(${REELS_LIFT_VAR}, 0px) + env(safe-area-inset-bottom, 0px))`",
    );
    expect(src).toContain('commentsOpen ? "h-[45dvh] shrink-0" : "h-full"');
    expect(src).toContain("transition-[height] duration-300 motion-reduce:transition-none");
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

describe("one chrome for every reel", () => {
  it("draws the same markup over a 9:16, square, 16:9 and 2.39 reel: no stacked block", () => {
    const shapes = [9 / 16, 1, 16 / 9, 2.39].map((ratio) => chrome({ ratio }));
    for (const html of shapes) {
      expect(html).toBe(shapes[0]);
      expect(html).not.toContain("data-reel-actions");
      expect(html).not.toContain("data-reel-stacked");
      expect(html).not.toContain("data-reel-info");
      expect(html.toLowerCase()).not.toContain("stacked");
    }
    const page916 = page([reel()]);
    expect(page916).toContain("data-reel-chrome");
  });

  it("puts the rail down the left: creator, Like, Comments, Views, Share, Report", () => {
    const html = chrome();
    expect(railNames(html)).toEqual([
      "@diani_days",
      "Follow @diani_days",
      "Like, 214",
      "Comments, 18",
      "1.8K views",
      "Share",
      "Report",
    ]);
    expect(railOf(html)).toMatch(/<span role="img" aria-label="1\.8K views"/);
    expect(railOf(html)).not.toMatch(/<button[^>]*aria-label="1\.8K views"/);
    expect(railOf(html)).toContain('aria-pressed="false"');
    // The numbers still show under the icons.
    expect(railOf(html)).toMatch(/>214<\/span>/);
    expect(railOf(html)).toMatch(/>1\.8K<\/span>/);
    // Its 12 px gaps give way first; every item stays a 48 px target.
    expect(railOf(html).match(/class="block h-3 min-h-0 shrink"/g)?.length).toBe(5);
  });

  it("makes the rail a scroll box only while its items overflow it (keys page the reels)", () => {
    const html = chrome();
    // The server's render: every item, no scroll box (fitRail sets data-fit / data-overflow on
    // the client, before paint, only when the items don't fit).
    expect(railOf(html)).toMatch(
      /^data-reel-rail="" class="group\/rail [^"]*\boverflow-visible\b[^"]* data-\[overflow\]:overflow-y-auto data-\[overflow\]:\[scrollbar-width:none\]"/,
    );
    expect(railOf(html)).not.toContain("data-overflow=");
    expect(railOf(html)).not.toContain("data-fit=");
    const src = read("src/components/videos/VideoSlideChrome.tsx");
    expect(src).toContain("const over = () => el.scrollHeight - el.clientHeight > 1;");
    expect(src).toContain('el.toggleAttribute("data-overflow", over());');
  });

  it("lets Views, then the avatar, give way when the rail is short, never an action (OWN-2)", () => {
    const html = chrome();
    // Views and its gap go from fit 1; the avatar (with follow) and its gap at fit 2.
    expect(railOf(html)).toMatch(
      /<div class="contents group-data-\[fit=1\]\/rail:hidden group-data-\[fit=2\]\/rail:hidden"><span aria-hidden="true" class="block h-3 min-h-0 shrink"><\/span><span role="img" aria-label="1\.8K views"/,
    );
    expect(railOf(html)).toMatch(
      /^[^]*?<div class="contents group-data-\[fit=2\]\/rail:hidden"><div class="relative shrink-0"><button type="button" aria-label="@diani_days"/,
    );
    // Like, Comments, Share and Report are never inside a giving-way wrapper.
    for (const name of [
      'aria-label="Like, 214"',
      'aria-label="Comments, 18"',
      ">Share<",
      ">Report<",
    ]) {
      const at = railOf(html).indexOf(name);
      const before = railOf(html).slice(0, at);
      const open = (before.match(/<div class="contents/g) ?? []).length;
      const closed =
        (before.match(/<\/div>/g) ?? []).length -
        (before.match(/<div class="relative shrink-0">/g) ?? []).length;
      expect(open - closed, name).toBe(0);
    }
    const src = read("src/components/videos/VideoSlideChrome.tsx");
    expect(src).toContain("while (level < 2 && over()) el.dataset.fit = String(++level);");
    // The column's room is the room with the dock shown, in both states: the dock moving never
    // lays the chrome out again (no fit change on any slide during a swipe).
    expect(src).toContain("${REELS_DOCK} - 0.5rem)");
  });

  it("gives Subscribe, the handle and more / less hit areas and the white focus ring (IA-2)", () => {
    const long = reel({
      caption: "A long caption that runs well past one line, as the owner's did, with @cira_luxe",
    });
    const html = chrome({ label: { kind: "deal", brand: "Cira luxe" } }, long);
    const caption = html.slice(html.indexOf("data-reel-caption"));
    const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";
    // Subscribe: a button, 10 px up (the block's 4 px top padding and the 6 px gap keep it off the
    // rail) and 4 px down (half the gap to the handle).
    expect(caption).toMatch(/^data-reel-caption="true" class="[^"]* pt-1"/);
    expect(caption).toContain(
      `<button type="button" class="relative rounded-full px-2.5 py-1 text-[10px] font-bold before:absolute before:-inset-x-1 before:-bottom-1 before:-top-2.5 before:content-[&#x27;&#x27;] ${RING} bg-primary text-primary-foreground">`,
    );
    // The handle opens the profile (it stays when the avatar gives way), 4 px up.
    expect(caption).toContain(
      `<button type="button" class="relative rounded text-left before:absolute before:-inset-x-1 before:-top-1 before:bottom-0 before:content-[&#x27;&#x27;] ${RING}">diani_days</button>`,
    );
    // "… more" reaches up over the caption line it opens; a mention there stays on top.
    expect(caption).toMatch(
      /<button type="button" class="relative shrink-0 self-start rounded [^"]*before:absolute before:-inset-x-2 before:-bottom-1 before:content-\[&#x27;&#x27;\] before:-top-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">… more<\/button>/,
    );
    expect(caption).toContain(
      'class="relative z-10 font-semibold text-primary hover:underline">@cira_luxe',
    );
    // Every rail item (and More) shows the same ring.
    expect(railOf(html).match(new RegExp(`rounded-xl text-white ${RING}`, "g"))?.length).toBe(5);
    state.user = { id: "c2" };
    try {
      expect(railOf(chrome())).toMatch(
        new RegExp(`aria-label="Post options" class="[^"]*rounded-xl text-white ${RING}"`),
      );
    } finally {
      state.user = null;
    }
  });

  it("puts Subscribe, the handle, the caption and the paid label in the caption block, on its scrim", () => {
    const long = reel({
      caption: "A long caption that runs well past one line, as the owner's did, with @cira_luxe",
    });
    const html = chrome({ label: { kind: "deal", brand: "Cira luxe" } }, long);
    const caption = html.slice(html.indexOf("data-reel-caption"));
    expect(caption).toMatch(/^data-reel-caption="true" class="[^"]*min-h-\[7\.625rem\][^"]*pr-16/);
    expect(caption).toContain("Subscribe");
    expect(caption).toContain(">diani_days<");
    expect(caption).toContain("A long caption that runs well past one line");
    expect(caption).toContain("… more");
    expect(caption).toContain("Brand deal");
    expect(caption).toContain("Cira luxe");
    expect(caption).toContain(
      "linear-gradient(to top, rgb(0 0 0 / 0.85), rgb(0 0 0 / 0.8) calc(100% - 3rem), transparent)",
    );
  });

  it("lifts the column with the dock, in the dock's time, and not at all with reduced motion", () => {
    const html = chrome();
    expect(html).toMatch(
      /data-reel-chrome="true" class="[^"]*\bduration-300\b[^"]*ease-\[cubic-bezier\(0\.4,0,0\.2,1\)\][^"]*motion-reduce:transition-none/,
    );
    expect(html).toContain("transform:translateY(calc(-1 * var(--reels-lift, 0px)))");
    expect(html).toContain("bottom:env(safe-area-inset-bottom, 0px)");
    // It never comes within 8 px of the top bar while lifted; its room doesn't follow the dock.
    expect(html).toContain(
      "max-height:calc(100% - 4.5rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - calc(4rem + 1px) - 0.5rem)",
    );
    // The rail no longer moves by offsets.
    expect(html).not.toContain("transition-[bottom]");
  });

  it("your own reel: More (Post options) where Report is; no follow or Subscribe", () => {
    state.user = { id: "c2" };
    try {
      const html = chrome();
      expect(railNames(html)).toEqual([
        "@diani_days",
        "Like, 214",
        "Comments, 18",
        "1.8K views",
        "Share",
        "Post options",
      ]);
      expect(html).not.toContain('aria-label="Report"');
      expect(html).not.toContain(">Report<");
      expect(html).not.toContain("Subscribe");
      expect(html).not.toContain("Follow @diani_days");
      // In the same place as Report: the rail keeps its five gaps.
      expect(railOf(html).match(/class="block h-3 min-h-0 shrink"/g)?.length).toBe(5);
    } finally {
      state.user = null;
    }
  });

  it("draws the area's gradient from the picture's lower edge for a square or wide reel", () => {
    const g = (ratio: number | null) =>
      renderToStaticMarkup(createElement(ReelGradient, { ratio }));
    expect(g(9 / 16)).toContain("top:50%");
    expect(g(null)).toContain("top:50%");
    expect(g(16 / 9)).toContain("top:min(calc(50% + 50cqw / 1.7778), 100%)");
    expect(g(1)).toContain("top:min(calc(50% + 50cqw / 1), 100%)");
    expect(g(16 / 9)).toContain("z-[1]");
    // On the page: in the area, under the chrome, not while comments are open.
    const src = read("src/components/reels/ReelsPage.tsx");
    expect(src).toContain("{LAYOUT_ON && !commentsOpen && <ReelGradient ratio={ratio} />}");
    expect(page()).toContain("bg-gradient-to-t from-black via-black/70 to-transparent");
  });

  it("keeps the old offsets and gradient only for the pre-REELS_LAYOUT rollback (legacy)", () => {
    const html = chrome({ legacy: true });
    expect(html).toContain("bottom-52");
    expect(html).toContain("bottom-20");
    expect(html).toContain("bg-gradient-to-t");
    expect(html).toContain("top:min(calc(50% + 100vw / 3.5556), 100%)");
    expect(html).not.toContain("data-reel-chrome");
  });

  it("the composer's Reels view draws the same rail and caption without buttons", () => {
    const html = renderToStaticMarkup(
      createElement(VideoSlideChrome, {
        preview: true,
        post: reel(),
        caption: "",
        emptyCaption: "Your caption",
        label: null,
        ratio: 16 / 9,
      } as never),
    );
    expect(html).toContain("data-reel-chrome");
    expect(html).toContain("data-reel-rail");
    expect(html).toContain("data-reel-caption");
    expect(html).toContain("Your caption");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("--reels-lift");
    const preview = read("src/components/create/FullPreview.tsx");
    expect(preview).toContain(
      'reelPlace(nativeRatio, { vw: area.w, vh: area.h, dock: strip }, "above-dock")',
    );
    expect(preview).toContain('data-reel-preview="overlay"');
    expect(preview).toContain('data-reel-preview="legacy"');
    expect(preview).toContain("<ReelGradient ratio={nativeRatio} />");
    expect(preview).not.toContain("layout=");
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

  it("puts Full screen on a wide reel's picture, never in the rail, after the chrome (IA-3)", () => {
    const src = read("src/components/reels/ReelsPage.tsx");
    // Not in the media box any more: in a copy of the area and the picture's box drawn after the
    // chrome, so it comes after the creator and the caption in Tab and reading order.
    expect(
      src.slice(src.indexOf("data-reel-media={framed"), src.indexOf("{full && (")),
    ).not.toContain("FULLSCREEN_BUTTON");
    const media = src.slice(src.indexOf("<VideoSlideChrome"), src.indexOf("{commentsOpen && ("));
    expect(media).toContain("{offerFull && !full && framed && (");
    expect(media).toContain(
      '<div className="pointer-events-none absolute grid place-items-center" style={areaBox}>',
    );
    expect(media).toContain('<div className="relative" style={mediaBox}>');
    expect(media).toContain('{...{ [FULLSCREEN_BUTTON]: "" }}');
    expect(media).toContain('aria-label={t("reels.fullscreen.a11y")}');
    expect(media).toContain('title={t("reels.fullscreen")}');
    expect(media).toContain('"absolute bottom-2 right-2 bg-black/50"');
    expect(src).toContain("offersFullscreen(ratio !== null && ratio >= REEL_WIDE, canFull)");
    expect(FULLSCREEN_BUTTON).toBe("data-reel-fullscreen");
    // Not in the rail, for any reel.
    expect(chrome()).not.toContain("data-reel-fullscreen");
    expect(chrome()).not.toContain("Watch this reel full screen");
    // Before the shape is known (the server's render) there is no Full screen yet.
    expect(page()).not.toContain("data-reel-fullscreen");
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

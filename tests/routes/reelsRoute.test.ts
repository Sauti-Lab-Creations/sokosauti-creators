// The Reels tab's route (reels-rename SPEC 2): /reels is the page, /videos redirects there keeping
// `?p=`, the head names Reels, the sitemap lists /reels and not /videos, app mode keeps both, and
// llms.txt describes Home's videos and the Reels tab.
import { readFileSync } from "node:fs";
import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { APP_PATHS } from "../../src/lib/appMode";

vi.mock("@/components/reels/ReelsPage", () => ({ ReelsPage: () => null }));
vi.mock("@/components/reels/watchQuery", () => ({ watchQuery: {} }));

const reels = await import("../../src/routes/reels");
const videos = await import("../../src/routes/videos");

const ID = "3f2c1a4e-8b7d-4c6e-9f10-2a3b4c5d6e7f";

/** What /videos' beforeLoad throws for these search params. */
function redirectFor(search: Record<string, unknown>) {
  const parsed = videos.Route.options.validateSearch!(search as never);
  try {
    (videos.Route.options.beforeLoad as (ctx: { search: unknown }) => void)({ search: parsed });
  } catch (thrown) {
    return thrown;
  }
  throw new Error("no redirect");
}

describe("/videos redirects to /reels", () => {
  it("with no post", () => {
    const r = redirectFor({});
    expect(isRedirect(r)).toBe(true);
    expect((r as { options: unknown }).options).toMatchObject({
      to: "/reels",
      replace: true,
      search: {},
    });
  });

  it("keeps ?p=, so a shared link opens that reel first", () => {
    const r = redirectFor({ p: ID });
    expect((r as { options: unknown }).options).toMatchObject({
      to: "/reels",
      replace: true,
      search: { p: ID },
    });
  });

  it("checks ?p= the way /reels does", () => {
    expect(() => videos.Route.options.validateSearch!({ p: "not-a-uuid" } as never)).toThrow();
    expect(reels.Route.options.validateSearch!({ p: ID } as never)).toEqual({ p: ID });
  });
});

describe("/reels", () => {
  it("is the Reels page, named Reels, canonical at /reels", () => {
    const head = (
      reels.Route.options.head as () => {
        meta: Array<Record<string, string>>;
        links: Array<Record<string, string>>;
      }
    )();
    expect(head.meta).toContainEqual({ title: "Reels · SokoSauti Creators Hub" });
    expect(head.meta).toContainEqual({
      name: "description",
      content: "Watch full-screen reels from African creators on SokoSauti.",
    });
    expect(head.meta).toContainEqual({
      property: "og:title",
      content: "Reels · SokoSauti Creators Hub",
    });
    expect(head.meta).toContainEqual({
      property: "og:url",
      content: "https://creators.sokosauti.com/reels",
    });
    expect(head.links).toEqual([
      { rel: "canonical", href: "https://creators.sokosauti.com/reels" },
    ]);
  });
});

describe("where the tab is listed", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

  it("the sitemap lists /reels and not /videos", () => {
    const sitemap = read("src/routes/sitemap[.]xml.ts");
    expect(sitemap).toContain('{ path: "/reels", changefreq: "daily", priority: "0.9" }');
    expect(sitemap).not.toContain('"/videos"');
  });

  it("app mode shows /reels and keeps /videos for its redirect", () => {
    for (const p of ["/reels", `/reels?p=${ID}`, "/videos", `/videos?p=${ID}`]) {
      expect(APP_PATHS.test(p.split("?")[0]!), p).toBe(true);
    }
  });

  it("llms.txt names Home's videos and the Reels tab", () => {
    const llms = read("public/llms.txt");
    expect(llms).toContain(
      "Creators publish 4K-quality photos, videos (long-form included) and full-screen reels tagged by industry.",
    );
    expect(llms).toContain(
      "- [Home — creator feed](/): Mixed feed of photos, posts and videos from verified creators, ranked by quality.",
    );
    expect(llms).toContain(
      "- [Reels](/reels): Full-screen reels from creators — music, fashion, film and lifestyle.",
    );
    expect(llms).not.toContain("(/videos)");
  });

  it("the dock's tab is Reels, with the clapperboard, at /reels", () => {
    const shell = read("src/components/AppShell.tsx");
    // The tab's own name (Reels in every language), not a kind's plural (sw: "Reel").
    expect(shell).toMatch(
      /const VIDEOS_NAV: NavItemDef = \{ to: REELS_PATH, label: reelsTabLabel\(\), icon: Clapperboard \}/,
    );
    expect(shell).not.toContain("PlaySquare");
    expect(shell).not.toMatch(/kindPlural\("Video"\)/);
  });

  it("no link in the app still goes to /videos", () => {
    const files = [
      "src/components/ContentCard.tsx",
      "src/components/FeedPost.tsx",
      "src/components/PostDetailSheet.tsx",
      "src/components/posts/postOptions.ts",
      "src/components/videos/VideoSlideChrome.tsx",
      "src/components/upload/JustPosted.tsx",
      "src/components/upload/LiveCard.tsx",
      "src/lib/upload/labels.ts",
    ];
    for (const f of files) expect(read(f), f).not.toMatch(/["'`]\/videos\b/);
  });
});

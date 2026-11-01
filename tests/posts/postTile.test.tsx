// The profile grid's tile (create-v3 1.5): what it is called to TalkBack, its kind's badge, its
// 4:5 box and the 2x thumbnail, and phase 1b's paid chip on it.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PostTile } from "../../src/components/posts/PostTile";
import { tileA11y, tileDate, tileKind, type TilePost } from "../../src/components/posts/tileLabels";

const base: TilePost = {
  id: "p1",
  type: "Photo",
  title: "Plate",
  cover_url: "https://x.supabase.co/storage/v1/object/public/creator-media/u/1-cover.jpg",
  created_at: "2026-11-03T09:00:00Z",
  collab_brand: null,
  paid: null,
  slideCount: 0,
};
const BOOKED = {
  kind: "booked" as const,
  brand: { username: "kilimofresh", name: "Kilimo Fresh", handle: null },
  since: "2026-11-03T09:00:00Z",
};

const render = (post: TilePost) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <PostTile post={post} />
    </QueryClientProvider>,
  );

describe("the tile's words", () => {
  it("names the kind: Photo, Post for a carousel or Write, Video (stored Reel), Reel (stored Video)", () => {
    expect(tileKind(base)).toBe("Photo");
    expect(tileKind({ ...base, slideCount: 3 })).toBe("Post");
    expect(tileKind({ ...base, type: "Write" })).toBe("Post");
    expect(tileKind({ ...base, type: "Reel" })).toBe("Video");
    expect(tileKind({ ...base, type: "Video" })).toBe("Reel");
  });

  it("is spoken with its date and, when booked, its partnership", () => {
    expect(tileDate("2026-11-03T09:00:00Z")).toBe("3 Nov");
    expect(tileA11y(base)).toBe("Photo, 3 Nov. Open");
    expect(tileA11y({ ...base, type: "Reel", paid: BOOKED })).toBe(
      "Video, 3 Nov, paid partnership. Open",
    );
    // A Brand deal is the creator's own words: the chip shows it, the name doesn't claim it.
    expect(tileA11y({ ...base, paid: { kind: "deal", brand: "Tusker" } })).toBe(
      "Photo, 3 Nov. Open",
    );
  });
});

describe("the tile", () => {
  it("is one 4:5 button with a 2x Storage thumbnail, centred cover", () => {
    const html = render(base);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain("aspect-ratio:0.8");
    expect(html).toContain("/storage/v1/render/image/public/creator-media/u/1-cover.jpg");
    expect(html).toMatch(/width=2\d\d/);
    expect(html).toContain("object-cover object-center");
  });

  it("shows the kind's badge and the paid chip, never a trash icon of its own", () => {
    expect(render({ ...base, slideCount: 4 })).toContain("lucide-layers");
    // A video (stored Reel, on Home) plays; a reel (stored Video, the Reels tab) is a clapperboard.
    expect(render({ ...base, type: "Reel" })).toContain("lucide-play");
    expect(render({ ...base, type: "Video" })).toContain("lucide-clapperboard");
    const booked = render({ ...base, paid: BOOKED });
    expect(booked).toContain("Paid");
    expect(render(base)).not.toMatch(/lucide-trash/);
  });
});

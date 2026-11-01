// Home photo and carousel cards (reels-rename 5; owner, 1 Nov 2026: a tall photo's card takes its
// own shape up to 9:16, the full width, nothing cut, no blurred sides). The card is rendered to
// static markup with its data hooks faked; the shape a loaded file gets is frames.ts's (tested in
// tests/media/frames.test.ts) and the harness shots measure it in Chromium (reels-rename/after).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeedPost } from "../../src/lib/posts.functions";
import { HEADER_POLL_MS, pollImageSize } from "../../src/lib/media/headerPoll";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/postViews.functions", () => ({ recordPostView: async () => ({}) }));
vi.mock("@/lib/posts.functions", () => ({}));
vi.mock("@/hooks/use-in-view", () => ({
  useInView: () => ({ ref: { current: null }, inView: true }),
}));
vi.mock("@/hooks/use-watch-tracker", () => ({ useWatchTracker: () => {} }));
vi.mock("@/hooks/use-notifications", () => ({ publishPostMetricsRefresh: async () => {} }));
vi.mock("@/components/create/createStore", () => ({ useUploadBusy: () => false }));
vi.mock("../../src/components/PostDetailSheet", () => ({ PostDetailSheet: () => null }));

const { ContentCard } = await import("../../src/components/ContentCard");

const post = (over: Partial<FeedPost> = {}): FeedPost => ({
  id: "55555555-5555-4555-8555-555555555555",
  type: "Photo",
  title: "Kisha at the cafe",
  caption: "",
  category: null,
  industry: null,
  is_hd: false,
  views: 0,
  cover_url: "https://cdn.test/u/1-cover.jpg",
  media_url: null,
  trailer_url: null,
  slides: [],
  collab_brand: null,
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
});

const card = (p: FeedPost, initialRatio?: number) =>
  renderToStaticMarkup(createElement(ContentCard, { post: p, variant: "feed", initialRatio }));

/** The media box's aspect-ratio. */
const boxRatio = (html: string) => Number(/aspect-ratio:([\d.]+)/.exec(html)?.[1]);

describe("a Home photo card takes the photo's own shape, up to 9:16", () => {
  it("a 9:16 photo: a 0.5625 box the photo fills, no matte", () => {
    const html = card(post(), 9 / 16);
    expect(boxRatio(html)).toBeCloseTo(0.5625, 4);
    expect(html).not.toContain("data-photo-matte");
    expect(html).toMatch(/<img[^>]*class="[^"]*object-cover/);
  });

  it("taller than 9:16 (the owner's 0.467) starts at 9:16, never 4:5", () => {
    expect(boxRatio(card(post(), 0.467))).toBeCloseTo(0.5625, 4);
  });

  it("before anything is known: 4:5", () => {
    expect(boxRatio(card(post()))).toBeCloseTo(0.8, 4);
  });

  it("never draws a blurred copy of the photo", () => {
    for (const html of [card(post(), 0.467), card(post({ slides: five }), 0.467)]) {
      expect(html).not.toMatch(/blur-(xl|2xl)/);
      expect(html).not.toMatch(/<img[^>]*aria-hidden="true"/);
    }
  });

  it("a Home video (stored Reel) keeps its 4:5 window", () => {
    expect(
      boxRatio(card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }), 9 / 16)),
    ).toBeCloseTo(0.8, 4);
  });
});

const five = [1, 2, 3, 4, 5].map((i) => `https://cdn.test/u/1-slide-${i}.jpg`);

describe("a Home carousel: the counter over the photo, the dots under it", () => {
  it("shows 1/5 top-right, read as Photo 1 of 5", () => {
    const html = card(post({ slides: five }), 0.467);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('<span aria-hidden="true">1/5</span>');
    expect(html).toContain('<span class="sr-only">Photo 1 of 5</span>');
    // The old Layers count is gone from Home (the profile tile keeps its badge).
    expect(html).not.toContain("lucide-layers");
  });

  it("puts the dots in their own row under the media, not over the photo", () => {
    const html = card(post({ slides: five }), 0.467);
    const box = html.indexOf('class="relative w-full overflow-hidden');
    const dots = html.indexOf("data-carousel-dots");
    expect(box).toBeGreaterThan(-1);
    expect(dots).toBeGreaterThan(box);
    // The box closes before the dots row opens: it is the article's next child.
    expect(html).toMatch(/<\/div><\/div><div aria-hidden="true" data-carousel-dots=""/);
    const row = /<div aria-hidden="true" data-carousel-dots="" class="([^"]*)">(.*?)<\/div>/.exec(
      html,
    )!;
    expect(row[1]).toContain("h-5");
    expect(row[2].match(/<span/g)).toHaveLength(5);
    expect(row[2]).toContain("w-4 bg-primary");
    expect(row[2].match(/w-1\.5 bg-muted-foreground\/40/g)).toHaveLength(4);
    // No white pill over the photo any more.
    expect(html).not.toMatch(/w-4 bg-white|bg-white\/50/);
  });
});

describe("a carousel streaming in before its load event is never drawn cut", () => {
  /** Each slide's wrapper: whether it holds the matte, and its <img>'s fit. */
  const slides = (html: string) =>
    [
      ...html.matchAll(
        /<div class="relative h-full w-full shrink-0 overflow-hidden">(.*?)<img[^>]*class="([^"]*)"/g,
      ),
    ].map((m) => ({
      matte: m[1].includes("data-photo-matte"),
      fit: /object-contain/.test(m[2]) ? "contain" : /object-cover/.test(m[2]) ? "cover" : "?",
    }));

  it("photo 1 known taller than 9:16 (the owner's 0.467): whole on the matte before it loads", () => {
    // Known before the load event, from JustPosted's prepared file or the polled image header.
    const s = slides(card(post({ slides: five }), 0.467));
    expect(s).toHaveLength(5);
    expect(s[0]).toEqual({ matte: true, fit: "contain" });
    // Slides 2 to 5 aren't known yet: drawn whole, no matte until their shape says they need it.
    for (const later of s.slice(1)) expect(later).toEqual({ matte: false, fit: "contain" });
  });

  it("photo 1 at the box's own shape fills it, before and after it loads", () => {
    const s = slides(card(post({ slides: five }), 9 / 16));
    expect(s[0]).toEqual({ matte: false, fit: "cover" });
  });

  it("nothing known yet: every slide whole, no matte (the box is 4:5 until a size arrives)", () => {
    const html = card(post({ slides: five }));
    expect(boxRatio(html)).toBeCloseTo(0.8, 4);
    for (const s of slides(html)) expect(s).toEqual({ matte: false, fit: "contain" });
  });

  it("fits photo 1 from its polled header against the box drawn now, and polls the slide on screen", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    // The box drawn now, not the loaded box (null until the load event).
    expect(src).toContain("const box = mediaRatio ?? placeholderRatio;");
    expect(src).toMatch(/const firstRaw = headerSize\s+\? headerSize\.w \/ headerSize\.h/);
    expect(src).toContain("slideRatios[i] ?? (i === 0 ? firstRaw : undefined)");
    expect(src).toContain("loadingFit(slideRaw(i), box)");
    // The slide on screen (2 to n) has its header polled too.
    expect(src).toMatch(/const img = slideImgs\.current\[slideIdx\];/);
    expect(src).toMatch(/pollImageSize\(img, \(w, h\) =>\s+setSlideRatios/);
  });
});

describe("first paint: the image header, polled once per frame (reels-rename 5.3)", () => {
  function fakeEnv() {
    let t = 0;
    const queue: Array<() => void> = [];
    return {
      env: {
        raf: (cb: () => void) => (queue.push(cb), queue.length),
        cancel: () => {
          queue.length = 0;
        },
        now: () => t,
      },
      frame(ms = 16) {
        t += ms;
        const cb = queue.shift();
        cb?.();
      },
      pending: () => queue.length,
    };
  }

  it("answers on the first frame the header gives a size, once", () => {
    const img = { naturalWidth: 0, naturalHeight: 0, complete: false };
    const f = fakeEnv();
    const seen: Array<[number, number]> = [];
    pollImageSize(img, (w, h) => seen.push([w, h]), f.env);
    f.frame();
    f.frame();
    expect(seen).toEqual([]);
    Object.assign(img, { naturalWidth: 1080, naturalHeight: 2340 });
    f.frame();
    expect(seen).toEqual([[1080, 2340]]);
    expect(f.pending()).toBe(0);
  });

  it("stops at load or error (the image is complete) and after 5 s", () => {
    const done = { naturalWidth: 0, naturalHeight: 0, complete: true };
    const f = fakeEnv();
    const seen: unknown[] = [];
    pollImageSize(done, () => seen.push(1), f.env);
    f.frame();
    expect(f.pending()).toBe(0);
    const slow = { naturalWidth: 0, naturalHeight: 0, complete: false };
    const g = fakeEnv();
    pollImageSize(slow, () => seen.push(2), g.env);
    for (let i = 0; i < 400 && g.pending(); i++) g.frame(16);
    expect(g.pending()).toBe(0);
    expect(seen).toEqual([]);
    expect(HEADER_POLL_MS).toBe(5000);
  });

  it("can be cancelled (the card loaded or went away)", () => {
    const img = { naturalWidth: 0, naturalHeight: 0, complete: false };
    const f = fakeEnv();
    const seen: unknown[] = [];
    const stop = pollImageSize(img, () => seen.push(1), f.env);
    stop();
    Object.assign(img, { naturalWidth: 10, naturalHeight: 10 });
    f.frame();
    expect(seen).toEqual([]);
  });

  it("the card polls its first photo, and nothing in the Home feed turns scroll anchoring off", () => {
    const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
    const src = read("src/components/ContentCard.tsx");
    expect(src).toContain("pollImageSize(img, (w, h) => setHeaderSize({ w, h }))");
    expect(src).toContain(
      "firstPaintRatio(frameKind, { initial: initialRatio, header: headerSize })",
    );
    for (const f of [
      "src/components/ContentCard.tsx",
      "src/components/FeedPost.tsx",
      "src/routes/index.tsx",
      "src/components/AppShell.tsx",
      "src/styles.css",
    ]) {
      expect(read(f), f).not.toMatch(
        /overflow-anchor:\s*none|overflowAnchor|\[overflow-anchor:none\]/,
      );
    }
  });
});

describe("a Home video (stored Reel) with long-form on Home (reels-rename 4)", () => {
  const video = post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" });

  it("loads only its metadata until half of it is on screen", () => {
    const html = card(video, 16 / 9);
    expect(html).toMatch(/<video[^>]*preload="metadata"/);
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain('preload={onScreen ? "auto" : "metadata"}');
    // onScreen is "at least half of the card is on screen".
    expect(src).toMatch(/e\.isIntersecting && e\.intersectionRatio >= 0\.5/);
  });

  it("shows Full when Home cuts it or it is over a minute (frames.ts homeFullChip)", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("homeFullChip(rawRatio, seconds)");
    expect(src).toContain('aria-label={t("card.full.a11y")}');
  });
});

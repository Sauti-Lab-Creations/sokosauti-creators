// Home photo, carousel and video cards (owner, 1 Nov 2026, after #39 in production: "an Instagram
// like height for photos, but photos should fit well inside the height ... No content should be
// cropped out"): every card is the full width at its media's own shape kept within 4:5 to 1.91:1,
// the media drawn whole in it on a plain black matte, never a blur. The card is rendered to static
// markup with its data hooks faked; the shape a loaded file gets is frames.ts's (tested in
// tests/media/frames.test.ts) and the harness shots measure it in Chromium (home-fit/after).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeedPost } from "../../src/lib/posts.functions";
import { HEADER_POLL_MS, pollImageSize, probeImageSize } from "../../src/lib/media/headerPoll";
import { postsCopy } from "../../src/components/posts/copy";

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

/** Every shape class of the owner's rule: [name, width over height, Home's card]. */
const SHAPES: Array<[string, number, number]> = [
  ["9:20", 9 / 20, 0.8],
  ["9:19.5", 9 / 19.5, 0.8],
  ["9:16", 9 / 16, 0.8],
  ["3:4", 3 / 4, 0.8],
  ["4:5", 4 / 5, 0.8],
  ["1:1", 1, 1],
  ["16:9", 16 / 9, 16 / 9],
  ["1.91", 1.91, 1.91],
  ["4:1", 4, 1.91],
];
const barred = (raw: number, box: number) => Math.abs(raw - box) / box > 0.01;
/** Every <img> and <video> of a card's media box: none is ever drawn with a cover fit. */
const fits = (html: string) =>
  [...html.matchAll(/<(img|video)[^>]*class="([^"]*)"/g)].map((m) =>
    /object-contain/.test(m[2]) ? "contain" : /object-cover/.test(m[2]) ? "cover" : "?",
  );

describe("every Home card: its media's shape within 4:5 to 1.91:1, drawn whole", () => {
  it("a photo of every shape class: the box, and the photo contained in it", () => {
    for (const [name, raw, box] of SHAPES) {
      const html = card(post(), raw);
      expect(boxRatio(html), name).toBeCloseTo(box, 4);
      expect(fits(html), name).toEqual(["contain"]);
      expect(html, name).not.toContain("object-cover");
    }
  });

  it("a carousel of every shape class: photo 1's box, every slide contained, the matte when it bars", () => {
    for (const [name, raw, box] of SHAPES) {
      const html = card(post({ slides: five }), raw);
      expect(boxRatio(html), name).toBeCloseTo(box, 4);
      expect(fits(html), name).toEqual(Array(5).fill("contain"));
      const first = /<div class="relative h-full w-full shrink-0 overflow-hidden">(.*?)<img/.exec(
        html,
      )!;
      expect(first[1].includes("data-photo-matte"), name).toBe(barred(raw, box));
    }
  });

  it("a Home video (stored Reel) of every shape class: no 4:5 window, the whole frame, the matte when it bars", () => {
    for (const [name, raw, box] of SHAPES) {
      const html = card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }), raw);
      expect(boxRatio(html), name).toBeCloseTo(box, 4);
      expect(fits(html), name).toEqual(["contain"]);
      expect(html.includes("data-photo-matte"), name).toBe(barred(raw, box));
    }
  });

  it("the owner's cases: a 9:19.5 carousel and a 9:16 video start at 4:5, never taller", () => {
    expect(boxRatio(card(post({ slides: five }), 0.467))).toBeCloseTo(0.8, 4);
    expect(boxRatio(card(post(), 0.467))).toBeCloseTo(0.8, 4);
    expect(
      boxRatio(card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }), 9 / 16)),
    ).toBeCloseTo(0.8, 4);
  });

  it("before anything is known: 4:5, nothing drawn cut", () => {
    expect(boxRatio(card(post()))).toBeCloseTo(0.8, 4);
    const video = card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }));
    expect(boxRatio(video)).toBeCloseTo(0.8, 4);
    expect(fits(video)).toEqual(["contain"]);
    expect(video).not.toContain("data-photo-matte");
  });

  it("never draws a blurred copy of the photo", () => {
    for (const html of [card(post(), 0.467), card(post({ slides: five }), 0.467)]) {
      expect(html).not.toMatch(/blur-(xl|2xl)/);
      expect(html).not.toMatch(/<img[^>]*aria-hidden="true"/);
    }
  });

  it("the only cover fit left in the card is the rollback's (FEED_FRAMES off)", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain(
      'const singleMediaFit = isFeed && !FEED_FRAMES ? "object-cover object-center" : "object-contain";',
    );
    expect(src.match(/object-cover/g)).toHaveLength(1);
  });
});

const five = [1, 2, 3, 4, 5].map((i) => `https://cdn.test/u/1-slide-${i}.jpg`);

describe("a Home carousel: the counter over the photo, the dots in FeedPost's action row", () => {
  it("shows 1/5 top-right, read as Photo 1 of 5", () => {
    const html = card(post({ slides: five }), 0.467);
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('<span aria-hidden="true">1/5</span>');
    expect(html).toContain('<span class="sr-only">Photo 1 of 5</span>');
    // The old Layers count is gone from Home (the profile tile keeps its badge).
    expect(html).not.toContain("lucide-layers");
  });

  it("draws no dots of its own: the card is no taller than a photo's (tests/feed/carouselDots)", () => {
    const html = card(post({ slides: five }), 0.467);
    expect(html).not.toContain("data-carousel-dots");
    // The article holds only the media box: nothing under it adds height.
    expect(html).toMatch(/<\/div><\/article>$/);
    // No white pill over the photo either.
    expect(html).not.toMatch(/w-4 bg-white|bg-white\/50/);
    // The photo on screen goes to the caller, which draws the dots in its action row.
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toMatch(
      /const showSlide = \(idx: number\) => \{\s+setSlideIdx\(idx\);\s+onSlide\?\.\(idx\);/,
    );
    expect(src).not.toContain("<CarouselDots");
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

  it("photo 1 known taller than 4:5 (the owner's 0.467): whole on the matte before it loads", () => {
    // Known before the load event, from JustPosted's prepared file or the polled image header.
    const s = slides(card(post({ slides: five }), 0.467));
    expect(s).toHaveLength(5);
    expect(s[0]).toEqual({ matte: true, fit: "contain" });
    // Slides 2 to 5 aren't known yet: drawn whole, no matte until their shape says they need it.
    for (const later of s.slice(1)) expect(later).toEqual({ matte: false, fit: "contain" });
  });

  it("photo 1 at the box's own shape fills it, drawn whole, before and after it loads", () => {
    const s = slides(card(post({ slides: five }), 4 / 5));
    expect(s[0]).toEqual({ matte: false, fit: "contain" });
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

  /** A detached image: its header arrives (`header`), then it loads (`load`), or breaks. */
  function fakeProbe() {
    const img = {
      src: "",
      decoding: "auto" as HTMLImageElement["decoding"],
      onload: null as (() => void) | null,
      naturalWidth: 0,
      naturalHeight: 0,
      complete: false,
    };
    return {
      img,
      make: () => img,
      header(w: number, h: number) {
        Object.assign(img, { naturalWidth: w, naturalHeight: h });
      },
      load(w: number, h: number) {
        Object.assign(img, { naturalWidth: w, naturalHeight: h, complete: true });
        img.onload?.();
      },
    };
  }

  it("a video's poster: read from its header like a photo's, once", () => {
    const f = fakeEnv();
    const p = fakeProbe();
    const seen: Array<[number, number]> = [];
    probeImageSize("https://cdn.test/p.jpg", (w, h) => seen.push([w, h]), p.make, f.env);
    expect(p.img.src).toBe("https://cdn.test/p.jpg");
    expect(p.img.decoding).toBe("async");
    f.frame();
    p.header(1920, 1080);
    f.frame();
    expect(seen).toEqual([[1920, 1080]]);
    // Its load afterwards changes nothing: one answer, the handler gone.
    expect(p.img.onload).toBeNull();
    p.load(1920, 1080);
    expect(seen).toEqual([[1920, 1080]]);
    expect(f.pending()).toBe(0);
  });

  it("a poster slower than the poll's 5 s still gives the card its shape when it loads", () => {
    const f = fakeEnv();
    const p = fakeProbe();
    const seen: Array<[number, number]> = [];
    probeImageSize("https://cdn.test/p.jpg", (w, h) => seen.push([w, h]), p.make, f.env);
    for (let i = 0; i < 400 && f.pending(); i++) f.frame(16);
    expect(f.pending()).toBe(0);
    expect(seen).toEqual([]);
    // 7 s in (the review's held poster): the load answers though the poll gave up.
    p.load(1080, 1080);
    expect(seen).toEqual([[1080, 1080]]);
  });

  it("a cancelled probe (the metadata came first, the card went away) never answers", () => {
    const f = fakeEnv();
    const p = fakeProbe();
    const seen: unknown[] = [];
    const stop = probeImageSize("https://cdn.test/p.jpg", () => seen.push(1), p.make, f.env);
    stop();
    expect(p.img.onload).toBeNull();
    p.load(1920, 1080);
    f.frame();
    expect(seen).toEqual([]);
  });

  it("a broken poster never answers (the card keeps its first box until the metadata)", () => {
    const f = fakeEnv();
    const p = fakeProbe();
    const seen: unknown[] = [];
    probeImageSize("https://cdn.test/p.jpg", () => seen.push(1), p.make, f.env);
    p.img.complete = true;
    f.frame();
    expect(f.pending()).toBe(0);
    expect(seen).toEqual([]);
  });

  it("the card polls its first photo, and nothing in the Home feed turns scroll anchoring off", () => {
    const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
    const src = read("src/components/ContentCard.tsx");
    expect(src).toContain("pollImageSize(img, (w, h) => setHeaderSize({ w, h }))");
    expect(src).toContain(
      "firstPaintRatio(frameKind, { initial: initialRatio, header: headerSize })",
    );
    // A Home video's poster is read the same way, so a square or wide video starts at its shape.
    expect(src).toContain("return probeImageSize(posterUrl, (w, h) => setHeaderSize({ w, h }));");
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

  it("shows Full when Home shows it smaller than its shape or it is over a minute (frames.ts homeFullChip)", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain("homeFullChip(rawRatio, seconds)");
    expect(src).toContain('aria-label={t("card.full.a11y")}');
  });

  it("names Full for what it does now: the video bigger, never a part the card hides", () => {
    const { en } = postsCopy;
    const sw = postsCopy.sw!;
    // Its spoken name starts with the word on the chip, so "tap Full" works by voice (WCAG 2.5.3).
    expect(en["card.full"]).toBe("Full");
    expect(sw["card.full"]).toBeUndefined();
    for (const name of [en["card.full.a11y"], sw["card.full.a11y"]!]) {
      expect(name.startsWith(`${en["card.full"]}:`), name).toBe(true);
      expect(name, name).not.toMatch(/full video|whole|yote|the rest|part/i);
    }
    expect(en["card.full.a11y"]).toBe("Full: watch the video bigger, with controls");
  });
});

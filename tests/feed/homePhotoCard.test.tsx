// Home photo, carousel and video cards (owner, 1 Nov 2026, after #40 reached production, choosing
// "B Instagram 4:5": "Every card fills the width at Instagram's height, no black space. A tall photo
// or video shows its middle; the top and bottom are trimmed in the feed only"): every card is the
// full width at its media's own shape kept within 4:5 to 1.91:1, the media filling it (cover,
// centred), with no matte and no blur; a tap on a photo, or Full on a video, opens the post sheet,
// which shows all of it. The card is rendered to static markup with its data hooks faked; the shape a
// loaded file gets is frames.ts's (tested in tests/media/frames.test.ts) and the harness shots
// measure it in Chromium (home-45/after).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { FeedPost } from "../../src/lib/posts.functions";
import { HEADER_POLL_MS, pollImageSize, probeImageSize } from "../../src/lib/media/headerPoll";
import { postsCopy } from "../../src/components/posts/copy";
import { detailFrame, homeFrame, homeTrimmed } from "../../src/lib/media/frames";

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
  ["3:2", 3 / 2, 3 / 2],
  ["16:9", 16 / 9, 16 / 9],
  ["1.91", 1.91, 1.91],
  ["2.39", 2.39, 1.91],
  ["4:1", 4, 1.91],
];
/** Every <img> and <video> of a card's media box, by its fit: on Home, all of them cover. */
const fits = (html: string) =>
  [...html.matchAll(/<(img|video)[^>]*class="([^"]*)"/g)].map((m) =>
    /object-cover object-center/.test(m[2])
      ? "cover"
      : /object-contain/.test(m[2])
        ? "contain"
        : "?",
  );
/** Each element fills the whole media box: absolute inset-0 (or the slide's full size), full size. */
const fillsBox = (html: string) =>
  [...html.matchAll(/<(img|video)[^>]*class="([^"]*)"/g)].every(
    (m) => /\bh-full\b/.test(m[2]) && /\bw-full\b/.test(m[2]),
  );

describe("every Home card: its media's shape within 4:5 to 1.91:1, filled, nothing empty", () => {
  it("a photo of every shape class: the box, and the photo filling it (cover, centred)", () => {
    for (const [name, raw, box] of SHAPES) {
      const html = card(post(), raw);
      expect(boxRatio(html), name).toBeCloseTo(box, 4);
      expect(fits(html), name).toEqual(["cover"]);
      expect(fillsBox(html), name).toBe(true);
      // No matte, no blur: nothing but the photo in the box.
      expect(html, name).not.toContain("data-photo-matte");
      expect(html, name).not.toContain("object-contain");
    }
  });

  it("a carousel of every shape class: photo 1's box, every slide filling it, no matte", () => {
    for (const [name, raw, box] of SHAPES) {
      const html = card(post({ slides: five }), raw);
      expect(boxRatio(html), name).toBeCloseTo(box, 4);
      expect(fits(html), name).toEqual(Array(5).fill("cover"));
      expect(fillsBox(html), name).toBe(true);
      expect(html, name).not.toContain("data-photo-matte");
    }
  });

  it("a Home video (stored Reel) of every shape class: its box, the video filling it, no matte", () => {
    for (const [name, raw, box] of SHAPES) {
      const html = card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }), raw);
      expect(boxRatio(html), name).toBeCloseTo(box, 4);
      expect(fits(html), name).toEqual(["cover"]);
      expect(fillsBox(html), name).toBe(true);
      expect(html, name).not.toContain("data-photo-matte");
    }
  });

  it("every shape class: Home trims exactly what is past its card; the post sheet shows it whole", () => {
    for (const [name, raw, box] of SHAPES) {
      const trimmed = homeTrimmed(raw, box);
      // In range nothing is trimmed; past it, what lies outside the card.
      expect(trimmed, name).toBeCloseTo(1 - Math.min(raw / box, box / raw), 9);
      if (Math.abs(raw - box) / box <= 0.01) expect(trimmed, name).toBeLessThan(0.011);
      for (const kind of ["Photo", "Reel"] as const) {
        expect(homeFrame(kind, raw * 1000, 1000).ratio, `${kind} ${name}`).toBeCloseTo(box, 9);
        const sheet = detailFrame(kind, raw * 1000, 1000);
        expect(sheet.fit, `${kind} ${name}`).toBe("contain");
      }
    }
    // The owner's numbers: a 9:16 video loses about 30 %, Kisha Dali's 9:19.5 photo 42 %.
    expect(homeTrimmed(9 / 16, 0.8)).toBeCloseTo(0.297, 3);
    expect(homeTrimmed(9 / 19.5, 0.8)).toBeCloseTo(0.423, 3);
  });

  it("the owner's cases: the 9:19.5 carousel and the 9:16 videos start at 4:5, filled", () => {
    const carousel = card(post({ slides: five }), 0.467);
    expect(boxRatio(carousel)).toBeCloseTo(0.8, 4);
    expect(fits(carousel)).toEqual(Array(5).fill("cover"));
    expect(boxRatio(card(post(), 0.467))).toBeCloseTo(0.8, 4);
    const video = card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }), 9 / 16);
    expect(boxRatio(video)).toBeCloseTo(0.8, 4);
    expect(fits(video)).toEqual(["cover"]);
    // Ian Wambani's wide photo: its own shape, filled exactly.
    expect(boxRatio(card(post(), 1.6))).toBeCloseTo(1.6, 4);
  });

  it("before anything is known: 4:5, filled, nothing empty", () => {
    expect(boxRatio(card(post()))).toBeCloseTo(0.8, 4);
    const video = card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }));
    expect(boxRatio(video)).toBeCloseTo(0.8, 4);
    expect(fits(video)).toEqual(["cover"]);
    expect(video).not.toContain("data-photo-matte");
    for (const f of fits(card(post({ slides: five })))) expect(f).toBe("cover");
  });

  it("never draws a blurred copy of the photo", () => {
    for (const html of [card(post(), 0.467), card(post({ slides: five }), 0.467)]) {
      expect(html).not.toMatch(/blur-(xl|2xl)/);
      expect(html).not.toMatch(/<img[^>]*aria-hidden="true"/);
    }
  });

  it("a grid card (search, More like this) still letterboxes: unchanged by Home's rule", () => {
    const grid = renderToStaticMarkup(
      createElement(ContentCard, { post: post(), variant: "grid", initialRatio: 0.467 }),
    );
    expect(fits(grid)).toEqual(["contain"]);
  });

  it("the only cover fit in the card is Home's, by the owner's choice (noCropGuard names it)", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toContain(
      'const singleMediaFit = isFeed ? "object-cover object-center" : "object-contain";',
    );
    expect(src.match(/object-cover/g)).toHaveLength(1);
    // Every Home photo, slide and video takes it; nothing on Home asks for the matte or a whole fit.
    expect(src).not.toMatch(
      /homeMatte|loadingFit|viewFit|coverWhole|slideWhole|slideMatte|videoMatte/,
    );
  });
});

describe('the whole post is one tap away (owner, 1 Nov 2026: "Tapping Full or the post shows all of it")', () => {
  const src = readFileSync(
    new URL("../../src/components/ContentCard.tsx", import.meta.url),
    "utf8",
  );

  it("a single tap on a Home photo or carousel opens the post sheet, a double tap still likes", () => {
    const onClick = src.slice(src.indexOf("onClick={() => {"), src.indexOf("onContextMenu"));
    // The double tap is checked first and cancels a pending single tap.
    expect(onClick).toMatch(
      /if \(now - lastTap\.current < DOUBLE_TAP_MS\) \{[\s\S]*?clearTimeout\(tapTimer\.current\)[\s\S]*?onDoubleTap\?\.\(\);/,
    );
    // A photo post's single tap opens the sheet once no second tap came.
    expect(onClick).toMatch(
      /if \(photoPost\) \{[\s\S]*?tapTimer\.current = setTimeout\(\(\) => \{[\s\S]*?setOpen\(true\);[\s\S]*?\}, DOUBLE_TAP_MS\);/,
    );
    expect(src).toContain("const DOUBLE_TAP_MS = 300;");
    // The timer goes when the card does.
    expect(src).toMatch(
      /if \(tapTimer\.current\) clearTimeout\(tapTimer\.current\);\s+\},\s+\[\],/,
    );
    // The sheet it opens is the post sheet, which shows every photo whole (detailFrame, contain),
    // at the carousel photo the card shows: a tap on slide 3 opens photo 3, not photo 1.
    expect(src).toMatch(
      /\{open && \(\s+<PostDetailSheet post=\{post\} initialSlide=\{slideIdx\} onClose=\{\(\) => setOpen\(false\)\} \/>\s+\)\}/,
    );
    expect(src.match(/<PostDetailSheet\b/g)).toHaveLength(1);
    // The tap and the keyboard button both open that one sheet.
    expect(src.match(/setOpen\(true\)/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it("from the keyboard too: a Home photo, carousel or Write cover has a button to the sheet", () => {
    const open =
      /<button type="button" class="sr-only focus-visible:not-sr-only[^"]*">See all of this post<\/button>/;
    for (const html of [
      card(post(), 9 / 16),
      card(post({ slides: five }), 0.467),
      card(post({ type: "Write" }), 1),
    ]) {
      expect(html).toMatch(open);
    }
    // A Home video has Full for that; a grid card opens the sheet on any tap already.
    expect(card(post({ type: "Reel", trailer_url: "https://cdn.test/v.mp4" }), 9 / 16)).not.toMatch(
      open,
    );
    const grid = renderToStaticMarkup(
      createElement(ContentCard, { post: post(), variant: "grid", initialRatio: 0.467 }),
    );
    expect(grid).not.toContain("See all of this post");
    expect(postsCopy.sw?.["card.open"]).toBe("Ona chapisho hili lote");
  });

  it("the post sheet shows every photo and video whole, unchanged", () => {
    const sheet = readFileSync(
      new URL("../../src/components/PostDetailSheet.tsx", import.meta.url),
      "utf8",
    );
    expect(sheet).toContain(
      "const frame = detailFrame(frameKind, mediaSize?.w ?? 0, mediaSize?.h ?? 0);",
    );
    for (const m of sheet.matchAll(/<(img|video)\b[^>]*?className="([^"]*)"/g)) {
      if (/avatar|rounded-full/.test(m[2])) continue;
      expect(m[2], m[0]).toContain("object-contain");
    }
    // The only cover fits in the sheet are round avatars, never the post's media.
    for (const line of sheet.split("\n").filter((l) => l.includes("object-cover"))) {
      expect(line, line).toContain("rounded-full");
    }
  });
});

const five = [1, 2, 3, 4, 5].map((i) => `https://cdn.test/u/1-slide-${i}.jpg`);

describe("Home fetches each image at the width its cover draws it", () => {
  const store = "https://x.supabase.co/storage/v1/object/public/creator-media/u/1-cover.jpg";
  const sizesOf = (html: string) =>
    [...html.matchAll(/<img[^>]*sizes="([^"]*)"/g)].map((m) => m[1]);
  it("a panorama's card asks for a rendition as wide as it is drawn; a tall photo's for the card", () => {
    // 4:1 alone: a 1.91 card, the photo drawn 2.09 × its width.
    expect(sizesOf(card(post({ cover_url: store }), 4))).toEqual([
      "(max-width: 640px) 210vw, 1008px",
    ]);
    expect(card(post({ cover_url: store }), 4)).toContain(
      "width=2400&amp;resize=contain&amp;quality=70 2400w",
    );
    // 9:19.5 alone: drawn as wide as its card.
    expect(sizesOf(card(post({ cover_url: store }), 9 / 19.5))).toEqual([
      "(max-width: 640px) 100vw, 480px",
    ]);
    // A grid card is unchanged: half the phone.
    const grid = renderToStaticMarkup(
      createElement(ContentCard, {
        post: post({ cover_url: store }),
        variant: "grid",
        initialRatio: 4,
      }),
    );
    expect(sizesOf(grid)).toEqual(["(max-width: 640px) 50vw, 240px"]);
  });
});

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

describe("a carousel streaming in before its load event fills its box", () => {
  /** Each slide's wrapper: whether it holds a matte, and its <img>'s fit. */
  const slides = (html: string) =>
    [
      ...html.matchAll(
        /<div class="relative h-full w-full shrink-0 overflow-hidden">(.*?)<img[^>]*class="([^"]*)"/g,
      ),
    ].map((m) => ({
      matte: m[1].includes("data-photo-matte"),
      fit: /object-cover object-center/.test(m[2]) ? "cover" : "?",
    }));

  it("photo 1 known taller than 4:5 (the owner's 0.467): its 4:5 box, every slide filling it", () => {
    // Known before the load event, from JustPosted's prepared file or the polled image header.
    const s = slides(card(post({ slides: five }), 0.467));
    expect(s).toHaveLength(5);
    for (const slide of s) expect(slide).toEqual({ matte: false, fit: "cover" });
  });

  it("nothing known yet: 4:5, every slide filling it (nothing moves when the size arrives)", () => {
    const html = card(post({ slides: five }));
    expect(boxRatio(html)).toBeCloseTo(0.8, 4);
    for (const s of slides(html)) expect(s).toEqual({ matte: false, fit: "cover" });
  });

  it("takes photo 1's shape from its polled header; the slides' own shapes don't matter on Home", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    expect(src).toMatch(/const firstRaw = headerSize\s+\? headerSize\.w \/ headerSize\.h/);
    expect(src).toContain("if (i === 0) headerImg.current = el;");
    // No per-slide fit any more: no slide header poll, no slide matte.
    expect(src).not.toContain("slideImgs");
    expect(src).toContain("className={`relative h-full w-full ${singleMediaFit}`}");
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
    // With v3b's stored size (migration 0025) between the caller's ratio and the header.
    expect(src).toContain(
      "firstPaintRatio(frameKind, { initial: initialRatio, stored, header: headerSize })",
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

  it("shows Full when its card trims it or it is over a minute, from the poster before the metadata", () => {
    const src = readFileSync(
      new URL("../../src/components/ContentCard.tsx", import.meta.url),
      "utf8",
    );
    // The stored length (0025) stands in for the metadata's until it arrives.
    expect(src).toContain("homeFullChip(rawRatio ?? firstRaw, seconds ?? storedSeconds(post))");
    expect(src).toContain('aria-label={t("card.full.a11y")}');
    // A 9:16 video known from its poster's header: the chip is in the first markup.
    expect(card(video, 9 / 16)).toContain('aria-label="Full: watch the whole video bigger');
    // A 16:9 one Home shows all of (short, length unknown yet): no chip.
    expect(card(video, 16 / 9)).not.toContain('aria-label="Full:');
  });

  it("names Full for what it does: the whole video bigger, with controls", () => {
    const { en } = postsCopy;
    const sw = postsCopy.sw!;
    // Its spoken name starts with the word on the chip, so "tap Full" works by voice (WCAG 2.5.3).
    expect(en["card.full"]).toBe("Full");
    expect(sw["card.full"]).toBeUndefined();
    for (const name of [en["card.full.a11y"], sw["card.full.a11y"]!]) {
      expect(name.startsWith(`${en["card.full"]}:`), name).toBe(true);
    }
    expect(en["card.full.a11y"]).toBe("Full: watch the whole video bigger, with controls");
    expect(sw["card.full.a11y"]).toBe("Full: tazama video yote kubwa zaidi, na vidhibiti");
  });
});

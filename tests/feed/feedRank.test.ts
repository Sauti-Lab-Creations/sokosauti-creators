// The home feed ranker and the history it is fed: the card a load opens on
// must keep switching (post and creator), the opening cards must come from
// different creators, and the same inputs must always give the same order so
// a server render and the browser agree. Pure functions, no backend.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  rankFeed,
  spreadCreators,
  type FeedTaste,
  type RankPost,
  type WatchStats,
} from "../../src/lib/feed-rank";
import { landingStays, seenKey } from "../../src/lib/feed-taste";

const NOW = Date.parse("2026-10-19T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
// Distinct leading digits: seen lists and top history key posts by their first 10.
const uuid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const num = (p: { id: string }) => Number(p.id.slice(0, 8));
const CATS = ["Fashion", "Lifestyle", "Food", "Travel"];
const NO_STATS = new Map<string, WatchStats>();

function post(n: number, creator: string, over: Partial<RankPost> = {}): RankPost {
  return {
    id: uuid(n),
    type: "Photo",
    category: CATS[n % CATS.length],
    industry: null,
    is_hd: false,
    views: 5,
    created_at: daysAgo(n),
    creator: { id: creator },
    likes: 0,
    comments: 0,
    ...over,
  };
}

/**
 * The library as it is today: 20 non-video posts, "sokosauti" owns 7 of them
 * with by far the most views; nine other creators have one or two each.
 */
function library(): RankPost[] {
  const soko = [300, 200, 150, 120, 90, 60, 38].map((views, i) =>
    post(i + 1, "sokosauti", {
      views,
      is_hd: true,
      likes: 4 - (i % 3),
      comments: i % 2,
      created_at: daysAgo(3 + i * 4),
    }),
  );
  const others = ["amina", "baraka", "chebet", "dalia", "eli", "faith", "gitau", "hawa", "imani"];
  let n = soko.length + 1;
  const rest = others.flatMap((creator, ci) =>
    Array.from({ length: ci < 4 ? 2 : 1 }, (_, k) =>
      post(n++, creator, {
        type: ci % 3 ? "Photo" : "Reel",
        category: CATS[(ci + k) % CATS.length],
        views: 1 + ((ci * 7 + k * 3) % 15),
        likes: k,
        created_at: daysAgo(1 + ci * 5 + k * 9),
      }),
    ),
  );
  return [...soko, ...rest];
}

function taste(over: Partial<FeedTaste> = {}): FeedTaste {
  return {
    seed: "viewer-1",
    visit: "v0",
    cat: [],
    creator: [],
    type: [],
    industry: [],
    seen: [],
    tops: [],
    ...over,
  };
}

const rank = (posts: RankPost[], over: Partial<FeedTaste> = {}) =>
  rankFeed({ posts, stats: NO_STATS, taste: taste(over), now: NOW });

/**
 * Consecutive feed loads for one viewer, each with a new visit token and the
 * cards earlier loads opened on fed back as history, as the browser does.
 * With `impressions`, the first three cards of each load also count as seen.
 */
function simulate(posts: RankPost[], loads: number, { impressions = false, base = {} } = {}) {
  let tops: [string, string][] = [];
  const seen: string[] = [];
  const feeds: RankPost[][] = [];
  for (let i = 0; i < loads; i++) {
    const feed = rank(posts, { ...base, visit: `load-${i}`, tops, seen: [...seen] });
    feeds.push(feed);
    if (!feed.length) continue;
    tops = [[seenKey(feed[0].id), feed[0].creator.id] as [string, string], ...tops].slice(0, 5);
    if (impressions) seen.unshift(...feed.slice(0, 3).map((p) => seenKey(p.id)));
  }
  return feeds;
}

const label = (p: RankPost) => `${p.creator.id}#${num(p)}`;
const creators = (feed: RankPost[]) => feed.map((p) => p.creator.id);

/** The spread's promise: a creator only follows themselves when nobody else is left. */
function expectSpread(feed: RankPost[]) {
  const opening = creators(feed.slice(0, 5));
  const available = new Set(creators(feed)).size;
  expect(new Set(opening).size).toBe(Math.min(opening.length, available));
  feed.forEach((p, i) => {
    if (i > 0 && p.creator.id === feed[i - 1].creator.id) {
      expect(new Set(creators(feed.slice(i))).size).toBe(1);
    }
  });
}

describe("rankFeed: the top switches on every load", () => {
  for (const impressions of [false, true]) {
    const variant = impressions ? " (first three cards seen each load)" : "";
    it(`never repeats a recent top or the last top's creator over 50 loads${variant}`, () => {
      const posts = library();
      const feeds = simulate(posts, 50, { impressions });
      const tops = feeds.map((f) => f[0]);
      console.log(`tops${variant}:`, tops.map(label).join(" "));

      tops.forEach((top, i) => {
        // Never one of the last five tops (the library has plenty else).
        expect(tops.slice(Math.max(0, i - 5), i).map((t) => t.id)).not.toContain(top.id);
        if (i > 0) expect(top.creator.id).not.toBe(tops[i - 1].creator.id);
      });
      // Many different posts get to lead, and the prolific creator leads no
      // more than its share of the library suggests.
      expect(new Set(tops.map((t) => t.id)).size).toBeGreaterThanOrEqual(14);
      expect(new Set(tops.map((t) => t.creator.id)).size).toBeGreaterThanOrEqual(6);
      expect(tops.filter((t) => t.creator.id === "sokosauti").length).toBeLessThanOrEqual(25);
      for (const feed of feeds) {
        expect(feed).toHaveLength(posts.length);
        expectSpread(feed);
      }
    });
  }

  it("keeps switching for a viewer whose taste favours the prolific creator", () => {
    const feeds = simulate(library(), 30, {
      impressions: true,
      base: { creator: [["sokosauti", 30]], cat: [["Fashion", 12]] },
    });
    const tops = feeds.map((f) => f[0]);
    tops.forEach((top, i) => {
      if (i > 0) expect(top.creator.id).not.toBe(tops[i - 1].creator.id);
    });
    expect(new Set(tops.map((t) => t.id)).size).toBeGreaterThanOrEqual(10);
    // Their feed doesn't collapse into what they already like.
    for (const feed of feeds) {
      const outside = feed
        .slice(0, 10)
        .filter((p) => p.creator.id !== "sokosauti" && p.category !== "Fashion");
      expect(outside.length).toBeGreaterThan(0);
      expectSpread(feed);
    }
  });

  it("switches the top's creator every load in a small library while anyone else has a post", () => {
    const libraries = [
      ["a", "a", "b"],
      ["sokosauti", "sokosauti", "sokosauti", "b", "c"],
      ["sokosauti", "sokosauti", "sokosauti", "sokosauti", "b", "c"],
      ["sokosauti", "sokosauti", "sokosauti", "sokosauti", "sokosauti", "b", "c", "d"],
    ];
    for (const owners of libraries) {
      const posts = owners.map((creator, i) => post(i + 1, creator, { views: 100 - i * 10 }));
      for (const impressions of [false, true]) {
        for (const seed of ["viewer-1", "viewer-2", "viewer-3"]) {
          const tops = simulate(posts, 60, { impressions, base: { seed } }).map((f) => f[0]);
          tops.forEach((top, i) => {
            if (i > 0) expect(top.creator.id).not.toBe(tops[i - 1].creator.id);
          });
          // And every post still gets to lead.
          expect(new Set(tops.map((t) => t.id)).size).toBe(posts.length);
        }
      }
    }
  });

  it("rotates through a single creator's posts", () => {
    const posts = [1, 2, 3, 4, 5].map((n) => post(n, "solo", { views: 100 * n }));
    const tops = simulate(posts, 15).map((f) => f[0].id);
    tops.forEach((id, i) => {
      expect(tops.slice(Math.max(0, i - 4), i)).not.toContain(id);
    });
    expect(new Set(tops).size).toBe(5);
  });

  it("alternates a two-post library and copes with one post or none", () => {
    const two = [post(1, "a", { views: 900 }), post(2, "a")];
    const tops = simulate(two, 6).map((f) => f[0].id);
    expect(tops).toEqual([0, 1, 2, 3, 4, 5].map((i) => (i % 2 ? tops[1] : tops[0])));
    expect(tops[0]).not.toBe(tops[1]);

    const one = [post(1, "a")];
    expect(simulate(one, 3).map((f) => f.map((p) => p.id))).toEqual([
      [one[0].id],
      [one[0].id],
      [one[0].id],
    ]);
    expect(rank([])).toEqual([]);
    expect(rank([], { tops: [["x", "y"]], seen: ["x"] })).toEqual([]);
  });

  it("gives the same order for the same seed, visit and history", () => {
    const posts = library();
    const history = {
      tops: [[seenKey(uuid(1)), "sokosauti"]] as [string, string][],
      seen: [seenKey(uuid(2))],
    };
    const a = rank(posts, { visit: "abc", ...history }).map((p) => p.id);
    const b = rank(library(), { visit: "abc", ...history }).map((p) => p.id);
    expect(b).toEqual(a);
    // A new visit rolls a new order.
    const orders = new Set(
      ["v1", "v2", "v3", "v4", "v5"].map((visit) =>
        rank(posts, { visit })
          .map((p) => p.id)
          .join(),
      ),
    );
    expect(orders.size).toBeGreaterThan(1);
  });

  it("returns every post exactly once", () => {
    const posts = library();
    const feed = rank(posts, { tops: [[seenKey(uuid(3)), "sokosauti"]], cat: [["Food", 5]] });
    expect([...feed.map((p) => p.id)].sort()).toEqual(posts.map((p) => p.id).sort());
  });
});

describe("spreadCreators: category views", () => {
  it("leaves an already spread feed as it is", () => {
    const feed = rank(library(), { visit: "cat" });
    expect(spreadCreators(feed)).toEqual(feed);
  });

  it("spreads a category slice of the ranked feed", () => {
    const feed = rank(library(), { visit: "cat" });
    for (const category of CATS) {
      const slice = feed.filter((p) => p.category === category);
      const spread = spreadCreators(slice);
      expect([...spread].sort((x, y) => x.id.localeCompare(y.id))).toEqual(
        [...slice].sort((x, y) => x.id.localeCompare(y.id)),
      );
      expectSpread(spread);
      // Its top is still the category's best-ranked card.
      expect(spread[0]).toBe(slice[0]);
    }
    expect(spreadCreators(feed.filter((p) => p.category === "Nope"))).toEqual([]);
  });

  it("spreads what follows cards already on screen around them", () => {
    const kept = [post(1, "a")];
    const ranking = ["a", "b", "a", "c", "a", "b"].map((c, i) => post(i + 2, c));
    expect(spreadCreators(ranking, kept).map((p) => `${p.creator.id}${num(p)}`)).toEqual([
      "b3",
      "c5",
      "a2",
      "b7",
      "a4",
      "a6",
    ]);
    // On its own the ranking opens on "a" again, right behind a1.
    expect(spreadCreators(ranking)[0].creator.id).toBe("a");
  });

  it("keeps the feed spread where the browser's ranking replaces the server's", () => {
    for (let i = 0; i < 200; i++) {
      const server = rank(library(), { seed: "", visit: `ssr-${i}` });
      const browser = rank(library(), { visit: `load-${i}` });
      // As usePersonalFeed merges them: the landing card stays, or after a
      // scroll the cards the viewer reached; the new ranking follows.
      for (const kept of [server.slice(0, 1), server.slice(0, 4)]) {
        const ids = new Set(kept.map((p) => p.id));
        const rest = browser.filter((p) => !ids.has(p.id));
        expectSpread([...kept, ...spreadCreators(rest, kept)]);
      }
    }
  });

  it("keeps rank order apart from the moves it needs", () => {
    const posts = ["a", "a", "a", "b", "c", "b"].map((c, i) => post(i + 1, c));
    expect(spreadCreators(posts).map((p) => `${p.creator.id}${num(p)}`)).toEqual([
      "a1",
      "b4",
      "c5",
      "a2",
      "b6",
      "a3",
    ]);
  });
});

describe("landingStays: the card a load lands on", () => {
  const card = {
    id: uuid(7),
    type: "Photo",
    category: null,
    industry: null,
    creator: { id: "amina" },
  };

  it("stays when it is new to the viewer and didn't open a recent load", () => {
    expect(landingStays(card, false, [])).toBe(true);
    expect(landingStays(card, false, [[seenKey(uuid(1)), "sokosauti"]])).toBe(true);
    // A creator who led an older load (not the last one) may lead again.
    expect(
      landingStays(card, false, [
        [seenKey(uuid(1)), "sokosauti"],
        [seenKey(uuid(9)), "amina"],
      ]),
    ).toBe(true);
  });

  it("gives way when seen, when it opened a recent load, or when its creator led last time", () => {
    expect(landingStays(card, true, [])).toBe(false);
    expect(
      landingStays(card, false, [
        [seenKey(uuid(1)), "sokosauti"],
        [seenKey(uuid(2)), "baraka"],
        [seenKey(uuid(7)), "amina"],
      ]),
    ).toBe(false);
    expect(landingStays(card, false, [[seenKey(uuid(9)), "amina"]])).toBe(false);
  });
});

describe("top history in the browser", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function storage(fail = false) {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => {
        if (fail) throw new Error("blocked");
        return data.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (fail) throw new Error("quota");
        data.set(k, v);
      },
    };
  }

  async function load(localStorage: ReturnType<typeof storage>) {
    vi.stubGlobal("window", { localStorage });
    vi.resetModules();
    return import("../../src/lib/feed-taste");
  }

  const p = (n: number, creator: string) => ({
    id: uuid(n),
    type: "Photo",
    category: null,
    industry: null,
    creator: { id: creator },
  });

  it("keeps one top per load, newest first, five at most, and sends only earlier loads", async () => {
    const store = storage();
    const t = await load(store);
    t.noteTop(p(1, "sokosauti"));
    // The feed settled on another card during the same load: latest wins.
    t.noteTop(p(2, "amina"));
    expect(t.recentTops()).toEqual([]);
    t.rollVisit();
    expect(t.recentTops()).toEqual([[seenKey(uuid(2)), "amina"]]);
    for (let n = 3; n <= 8; n++) {
      t.noteTop(p(n, `c${n}`));
      t.rollVisit();
    }
    const tops = t.recentTops();
    expect(tops.map(([post]) => post)).toEqual([8, 7, 6, 5, 4].map((n) => seenKey(uuid(n))));
    expect(t.tastePayload("seed")?.tops).toEqual(tops);
    expect(JSON.parse(store.data.get("ss_feed_tops_v1") ?? "[]")).toHaveLength(5);

    // Survives a page reload.
    const again = await load(store);
    expect(again.recentTops()).toEqual(tops);
  });

  it("gives every feed load its own visit token", async () => {
    const t = await load(storage());
    const first = t.tastePayload("seed")?.visit;
    expect(t.tastePayload("seed")?.visit).toBe(first);
    t.rollVisit();
    expect(t.tastePayload("seed")?.visit).not.toBe(first);
  });

  it("tolerates blocked storage and junk left in it", async () => {
    const blocked = await load(storage(true));
    expect(() => blocked.noteTop(p(1, "a"))).not.toThrow();
    blocked.rollVisit();
    expect(blocked.recentTops()).toEqual([[seenKey(uuid(1)), "a"]]);

    const junk = storage();
    junk.data.set("ss_feed_tops_v1", JSON.stringify([["v", "k"], 3, ["v", seenKey(uuid(2)), "b"]]));
    expect((await load(junk)).recentTops()).toEqual([[seenKey(uuid(2)), "b"]]);
    junk.data.set("ss_feed_tops_v1", "{not json");
    const t = await load(junk);
    expect(t.recentTops()).toEqual([]);

    expect(t.cookieTops(undefined)).toEqual([]);
    expect(t.cookieTops("{not json")).toEqual([]);
    expect(t.cookieTops(JSON.stringify([["v", "k"], 3, ["v", seenKey(uuid(2)), "b"]]))).toEqual([
      [seenKey(uuid(2)), "b"],
    ]);
  });

  it("merges what another tab noted before writing", async () => {
    const store = storage();
    const tabA = await load(store);
    tabA.noteTop(p(1, "amina"));
    const tabB = await load(store);
    tabB.noteTop(p(2, "baraka"));

    tabA.rollVisit();
    expect(tabA.recentTops()).toEqual([
      [seenKey(uuid(2)), "baraka"],
      [seenKey(uuid(1)), "amina"],
    ]);
    tabA.noteTop(p(3, "chebet"));
    const stored = JSON.parse(store.data.get("ss_feed_tops_v1") ?? "[]") as string[][];
    expect(stored.map(([, post]) => post)).toEqual([3, 2, 1].map((n) => seenKey(uuid(n))));
  });

  it("carries the history to server renders in a cookie", async () => {
    let jar = "";
    vi.stubGlobal("document", {
      set cookie(value: string) {
        jar = value.split(";")[0];
      },
    });
    const t = await load(storage());
    const tops: RankPost[] = [];
    for (let i = 0; i < 50; i++) {
      // What listPosts does for a server render: no profile, the cookie's tops.
      const [name, value] = jar.split("=");
      const cookie = name === t.TOPS_COOKIE ? decodeURIComponent(value) : undefined;
      const feed = rank(library(), { seed: "", visit: `ssr-${i}`, tops: t.cookieTops(cookie) });
      tops.push(feed[0]);
      t.noteTop(feed[0]);
      t.rollVisit();
    }
    tops.forEach((top, i) => {
      expect(tops.slice(Math.max(0, i - 5), i).map((s) => s.id)).not.toContain(top.id);
      if (i > 0) expect(top.creator.id).not.toBe(tops[i - 1].creator.id);
    });
    expect(jar.length).toBeLessThan(1000);
  });
});

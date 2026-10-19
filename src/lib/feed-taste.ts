// Per-viewer "For You" taste profile.
//
// Lives in this browser only (no PII, works signed out). Every attention
// signal — watch time, opening a post, likes, comments, shares, skips — nudges
// weights for the post's category, creator, type and industry. Weights decay
// with a 7-day half-life so the feed follows what the viewer is into *now*.
// The compact summary is sent to `listPosts`, which ranks matching work
// higher and demotes posts this viewer has already seen. Next to it sits a
// short history of the cards recent feed loads opened on, so the ranker can
// lead each load with something else; a cookie carries that history to
// server renders, which can't read storage.

const STORAGE_KEY = "ss_feed_taste_v1";
const TOPS_KEY = "ss_feed_tops_v1";
/** The top history again, as a cookie, for server renders. */
export const TOPS_COOKIE = "ss_feed_tops";
const EVENT = "ss:taste";
const HALF_LIFE_MS = 7 * 24 * 3_600_000;
const MAX_KEYS = 60;
const MAX_SEEN = 400;
const MAX_TOPS = 5;

type Weights = Record<string, number>;
type Taste = {
  v: 1;
  t: number; // last decay timestamp
  cat: Weights;
  creator: Weights;
  type: Weights;
  industry: Weights;
  seen: Record<string, [count: number, at: number]>;
};
type Top = [visit: string, post: string, creator: string];

export type TastePost = {
  id: string;
  type: string;
  category: string | null;
  industry: string | null;
  creator: { id: string };
};

export type TastePayload = {
  seed: string;
  /** Per-feed-load token: the ranker rolls its rotation on it. */
  visit: string;
  cat: [string, number][];
  creator: [string, number][];
  type: [string, number][];
  industry: [string, number][];
  seen: string[];
  /** Cards that opened this viewer's earlier feed loads, newest first. */
  tops: [post: string, creator: string][];
};

export type TasteSignal = { postId: string; weight: number };

/** How much each kind of interaction says about a viewer's taste. */
export const SIGNAL = {
  open: 2.5,
  like: 3,
  comment: 4,
  share: 3,
  save: 3,
  follow: 4,
  skip: -0.6,
} as const;

/** Compact post id used for "already seen" lists sent over the wire. */
export const seenKey = (id: string) => id.replace(/-/g, "").slice(0, 10);

// One token per feed load. The feed's rotation is seeded with it, so each
// load opens differently while background refreshes of the same view agree.
const newVisit = () => Math.random().toString(36).slice(2, 10);
let visit = newVisit();

/** Start a new feed load: the next ranking rolls a fresh rotation. */
export function rollVisit() {
  visit = newVisit();
}

function empty(): Taste {
  return { v: 1, t: Date.now(), cat: {}, creator: {}, type: {}, industry: {}, seen: {} };
}

let cache: Taste | null = null;
let topsCache: Top[] | null = null;

function load(): Taste {
  if (cache) return cache;
  if (typeof window === "undefined") return empty();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Taste) : null;
    cache = parsed && parsed.v === 1 ? parsed : empty();
  } catch {
    cache = empty();
  }
  return cache;
}

function prune(w: Weights) {
  const entries = Object.entries(w).filter(([, v]) => Math.abs(v) >= 0.05);
  if (entries.length > MAX_KEYS) {
    entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    entries.length = MAX_KEYS;
  }
  return Object.fromEntries(entries);
}

function decay(t: Taste) {
  const now = Date.now();
  const f = Math.pow(0.5, Math.max(0, now - t.t) / HALF_LIFE_MS);
  if (f < 0.999) {
    for (const w of [t.cat, t.creator, t.type, t.industry]) {
      for (const k of Object.keys(w)) w[k] *= f;
    }
    t.cat = prune(t.cat);
    t.creator = prune(t.creator);
    t.type = prune(t.type);
    t.industry = prune(t.industry);
  }
  t.t = now;
}

function save(t: Taste) {
  cache = t;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
  } catch {
    /* storage full or blocked — profile just won't persist */
  }
}

const bump = (w: Weights, key: string | null | undefined, by: number) => {
  if (!key) return;
  w[key] = Math.max(-6, Math.min(40, (w[key] ?? 0) + by));
};

/** Record an attention signal for a post (positive = wants more like it). */
export function noteAttention(post: TastePost, weight: number) {
  if (typeof window === "undefined" || !weight) return;
  const t = load();
  decay(t);
  bump(t.cat, post.category, weight);
  bump(t.creator, post.creator?.id, weight * 0.8);
  bump(t.type, post.type, weight * 0.3);
  bump(t.industry, post.industry, weight * 0.5);
  save(t);
  window.dispatchEvent(
    new CustomEvent<TasteSignal>(EVENT, { detail: { postId: post.id, weight } }),
  );
}

/** Attention weight for one watch session, from how long the viewer stayed. */
export function watchWeight(watchedMs: number, completed: boolean, inGrid: boolean) {
  const sec = watchedMs / 1000;
  let w = 0;
  if (completed) w = 3;
  else if (sec >= 10) w = 2;
  else if (sec >= 4) w = 1;
  else if (sec < 1.5) w = SIGNAL.skip;
  // Grid reels autoplay muted while the viewer scrolls past, so their dwell
  // time is a much weaker hint than a full-screen watch, and scrolling past
  // one isn't a deliberate skip.
  if (inGrid) return w > 0 ? w * 0.35 : 0;
  return w;
}

/** Mark a post as shown to this viewer so the feed keeps rotating. */
export function noteImpression(postId: string) {
  if (typeof window === "undefined") return;
  const t = load();
  const prev = t.seen[postId];
  const now = Date.now();
  // One impression per post per 20 minutes; scroll jitter shouldn't count.
  if (prev && now - prev[1] < 20 * 60_000) return;
  t.seen[postId] = [(prev?.[0] ?? 0) + 1, now];
  const ids = Object.keys(t.seen);
  if (ids.length > MAX_SEEN) {
    ids.sort((a, b) => t.seen[a][1] - t.seen[b][1]);
    for (const id of ids.slice(0, ids.length - MAX_SEEN)) delete t.seen[id];
  }
  save(t);
}

export function wasSeen(postId: string) {
  return !!load().seen[postId];
}

const isTop = (t: unknown): t is Top =>
  Array.isArray(t) && t.length === 3 && t.every((v) => typeof v === "string");

// Read storage every time: another tab, or the installed app, may have noted a
// top since. The in-memory copy only stands in while storage is unreadable.
function loadTops(): Top[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(TOPS_KEY) ?? "[]");
    topsCache = Array.isArray(parsed) ? parsed.filter(isTop).slice(0, MAX_TOPS) : [];
  } catch {
    topsCache ??= [];
  }
  return topsCache;
}

/**
 * Remember the card this feed load opened on. One entry per load: if the top
 * changes while the feed settles, the latest one wins.
 */
export function noteTop(post: TastePost) {
  if (typeof window === "undefined") return;
  const entry: Top = [visit, seenKey(post.id), post.creator?.id ?? ""];
  const tops = [entry, ...loadTops().filter(([v]) => v !== visit)].slice(0, MAX_TOPS);
  topsCache = tops;
  try {
    window.localStorage.setItem(TOPS_KEY, JSON.stringify(tops));
  } catch {
    /* storage full or blocked — the next load just can't steer away from it */
  }
  try {
    const value = encodeURIComponent(JSON.stringify(tops));
    document.cookie = `${TOPS_COOKIE}=${value}; path=/; max-age=2592000; samesite=lax`;
  } catch {
    /* cookies blocked — a server render just ranks without the history */
  }
}

const wireTops = (tops: Top[]): [post: string, creator: string][] =>
  tops.map(([, post, creator]) => [post.slice(0, 12), creator.slice(0, 60)]);

/** Cards that opened this viewer's earlier feed loads (not this one), newest first. */
export function recentTops(): [post: string, creator: string][] {
  if (typeof window === "undefined") return [];
  return wireTops(loadTops().filter(([v]) => v !== visit));
}

/** The same for a server render (a new load), from the `TOPS_COOKIE` value. */
export function cookieTops(value: string | undefined): [post: string, creator: string][] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? wireTops(parsed.filter(isTop).slice(0, MAX_TOPS)) : [];
  } catch {
    return [];
  }
}

/**
 * Whether the card a feed load landed on may stay first once the viewer's own
 * ranking arrives. The server render only knows their recent tops (from the
 * cookie), so one that opened a recent load or is by the creator who led last
 * time gives way to the ranked top, and so does one they have already seen
 * (`seen`: seen while the ranking leads with something they haven't).
 */
export function landingStays(post: TastePost, seen: boolean, tops: [string, string][]) {
  const key = seenKey(post.id);
  return !seen && !tops.some(([p]) => p === key) && post.creator?.id !== tops[0]?.[1];
}

const top = (w: Weights, n: number): [string, number][] =>
  Object.entries(w)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, n)
    .map(([k, v]) => [k.slice(0, 60), Math.round(v * 100) / 100]);

/** Compact profile for the feed ranker, or undefined on the server. */
export function tastePayload(seed: string): TastePayload | undefined {
  if (typeof window === "undefined") return undefined;
  const t = load();
  decay(t);
  // Most recently seen first; repeat views count once per entry, so send
  // heavily seen posts twice to deepen their demotion server-side.
  const seen = Object.entries(t.seen)
    .sort((a, b) => b[1][1] - a[1][1])
    .slice(0, 150)
    .flatMap(([id, [n]]) => (n > 2 ? [seenKey(id), seenKey(id)] : [seenKey(id)]));
  return {
    seed: seed.slice(0, 16),
    visit,
    cat: top(t.cat, 12),
    creator: top(t.creator, 20),
    type: top(t.type, 4),
    industry: top(t.industry, 8),
    seen: seen.slice(0, 180),
    tops: recentTops(),
  };
}

export function onTasteSignal(cb: (s: TasteSignal) => void) {
  if (typeof window === "undefined") return () => {};
  const handler = (e: Event) => cb((e as CustomEvent<TasteSignal>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

/** How alike two posts are, for pulling "more like this" up the feed. */
export function similarity(a: TastePost, b: TastePost) {
  let s = 0;
  if (a.creator?.id && a.creator.id === b.creator?.id) s += 2;
  if (a.category && a.category === b.category) s += 1.5;
  if (a.industry && a.industry === b.industry) s += 0.75;
  if (a.type === b.type) s += 0.5;
  return s;
}

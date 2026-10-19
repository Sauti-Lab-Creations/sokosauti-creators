// Feed ranking behind listPosts. No I/O: posts, watch stats and the viewer's
// taste profile go in, the ordered feed comes out. Every random choice is
// seeded (never Math.random), so the same inputs always give the same order
// and a server render agrees with the browser.

import { seenKey } from "@/lib/feed-taste";

export type RankPost = {
  id: string;
  type: string;
  category: string | null;
  industry: string | null;
  is_hd: boolean;
  views: number;
  created_at: string;
  creator: { id: string };
  likes: number;
  comments: number;
};

export type WatchStats = { sessions: number; ms: number; completions: number; skips: number };

/** The viewer's profile as listPosts receives it (built in src/lib/feed-taste.ts). */
export type FeedTaste = {
  seed: string;
  /** Per-feed-load token the rotation rolls on. */
  visit: string;
  cat: [string, number][];
  creator: [string, number][];
  type: [string, number][];
  industry: [string, number][];
  seen: string[];
  /** Cards that opened this viewer's recent feed loads, newest first. */
  tops: [post: string, creator: string][];
};

type Scored<P> = { p: P; affinity: number; score: number };

/** Opening cards drawn per load rather than taken in score order. */
const LEAD = 3;
/** How deep into the ranking each lead card is drawn from. */
const LEAD_POOL = 12;
/** Opening slots in which no creator appears twice while others are left. */
const OPENING = 5;

/** Normalise a weight list to [-0.4, 1] relative to the viewer's strongest interest. */
function affinityMap(list: [string, number][]) {
  const max = Math.max(1, ...list.map(([, w]) => w));
  return new Map(list.map(([k, w]) => [k, Math.max(-0.4, Math.min(1, w / max))]));
}

/** Deterministic 0..1 hash so SSR and the browser rank identically. */
function seededUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/** Narrow by each rule in turn, skipping any rule nothing left satisfies. */
function prefer<T>(items: T[], rules: ((item: T) => boolean)[]) {
  let pool = items;
  for (const rule of rules) {
    const kept = pool.filter(rule);
    if (kept.length) pool = kept;
  }
  return pool;
}

export function rankFeed<P extends RankPost>({
  posts,
  stats,
  taste,
  now,
}: {
  posts: P[];
  stats: Map<string, WatchStats>;
  taste: FeedTaste;
  now: number;
}): P[] {
  // Ranking = quality x recency x personal affinity x novelty x rotation.
  // Watch behaviour dominates quality: content people stay to watch (long
  // average watch time, high completion, few instant skips) is boosted and
  // content people scroll past is damped. Popularity is log-scaled so one
  // viral post can't sit on top for days, and the rotation term re-rolls on
  // every feed load per viewer so the feed keeps changing.
  const catAff = affinityMap(taste.cat);
  const creatorAff = affinityMap(taste.creator);
  const typeAff = affinityMap(taste.type);
  const industryAff = affinityMap(taste.industry);
  const seenCount = new Map<string, number>();
  for (const k of taste.seen) seenCount.set(k, (seenCount.get(k) ?? 0) + 1);
  const personal = catAff.size > 0 || creatorAff.size > 0;
  const rotationSeed = `${taste.seed}:${taste.visit}`;
  const seenOf = (id: string) => seenCount.get(seenKey(id)) ?? 0;

  const scored: Scored<P>[] = posts.map((p) => {
    const ageDays = Math.max(0, (now - new Date(p.created_at).getTime()) / 86_400_000);
    const raw = stats.get(p.id) ?? { sessions: 0, ms: 0, completions: 0, skips: 0 };

    // Bayesian smoothing: a post needs a handful of sessions before its
    // retention rates carry full weight, so 1 lucky view can't top the feed.
    const PRIOR = 5;
    const sessions = raw.sessions;
    const avgWatchSec = sessions > 0 ? raw.ms / sessions / 1000 : 0;
    const conf = sessions / (sessions + PRIOR);
    const completionRate = sessions > 0 ? raw.completions / sessions : 0;
    const skipRate = sessions > 0 ? raw.skips / sessions : 0;
    // Hold: saturating value of average dwell time (30s of watching ≈ 1.0).
    const hold = Math.min(1, avgWatchSec / 30);
    const attention = conf * (3 * hold + 2 * completionRate - 2.5 * skipRate);

    const engagement = 2 * p.likes + 3 * p.comments + 0.1 * (p.views ?? 0) + (p.is_hd ? 1 : 0);
    const quality = (1 + Math.log1p(engagement)) * (1 + Math.max(-0.75, Math.min(1.5, attention)));
    const recency = 1 / Math.pow(1 + ageDays, 0.6);

    // How well this post matches what this viewer pays attention to.
    const affinity =
      1 +
      1.2 * (catAff.get(p.category ?? "") ?? 0) +
      1.0 * (creatorAff.get(p.creator.id) ?? 0) +
      0.5 * (industryAff.get(p.industry ?? "") ?? 0) +
      0.3 * (typeAff.get(p.type) ?? 0);

    // Already shown to this viewer: step it down so unseen work rises.
    const seen = seenOf(p.id);
    const novelty = Math.pow(0.45, Math.min(seen, 3));

    // Exploration: barely-shown posts get a lift so work at the bottom of the
    // library can surface. Seeded (not Math.random) so SSR and browser agree.
    const freshness = 1 + 1.2 / (1 + sessions);
    const jitter = 0.6 + seededUnit(`${p.id}:${rotationSeed}`) * 0.9;
    return { p, affinity, score: quality * recency * affinity * novelty * freshness * jitter };
  });
  scored.sort((a, b) => b.score - a.score);

  // The opening cards rotate on every load. Scores spread far wider than the
  // rotation term, so by score alone one strong post, or one prolific
  // creator, would lead every load for every viewer. Instead each of the
  // first LEAD slots is drawn per load from the top of what qualifies,
  // weighted by rank so better work still leads more often (weighted sampling
  // without replacement: key = u^(1/w)). The first card is never by the
  // creator who led last time while anyone else has a post, and of what that
  // leaves never one that opened this viewer's recent loads (else the one that
  // led longest ago); creators who led lately are drawn less. Each next lead
  // card brings a new creator. Unseen posts come first throughout.
  const tops = taste.tops;
  const topAge = (id: string) => {
    const i = tops.findIndex(([post]) => post === seenKey(id));
    return i < 0 ? Infinity : i;
  };
  const lastTopCreator = tops[0]?.[1];
  const byOther = (s: Scored<P>) => s.p.creator.id !== lastTopCreator;
  const oldestTop = Math.max(-1, ...prefer(scored, [byOther]).map((s) => topAge(s.p.id)));
  const ledLately = (creator: string) => tops.filter(([, c]) => c === creator).length;
  const unseen = (s: Scored<P>) => seenOf(s.p.id) === 0;

  const lead: Scored<P>[] = [];
  while (lead.length < Math.min(LEAD, scored.length)) {
    const first = lead.length === 0;
    const creators = new Set(lead.map((s) => s.p.creator.id));
    const rules = first
      ? [byOther, (s: Scored<P>) => topAge(s.p.id) === oldestTop]
      : [(s: Scored<P>) => !creators.has(s.p.creator.id)];
    const pool = prefer(
      scored.filter((s) => !lead.includes(s)),
      [...rules, unseen],
    ).slice(0, LEAD_POOL);
    let pick = pool[0];
    let best = -1;
    pool.forEach((s, rank) => {
      const w = (first ? Math.pow(0.5, ledLately(s.p.creator.id)) : 1) / (rank + 1);
      const key = Math.pow(Math.max(1e-5, seededUnit(`${s.p.id}:${rotationSeed}:lead`)), 1 / w);
      if (key > best) {
        best = key;
        pick = s;
      }
    });
    lead.push(pick);
  }
  const ranked = [...lead, ...scored.filter((s) => !lead.includes(s))];

  // Keep discovery alive: when the feed is personalised, every 5th slot goes
  // to the best post outside the viewer's current interests so their feed
  // never collapses into one topic.
  let pool = ranked.map((s) => s.p);
  if (personal) {
    const explore = ranked.filter((s) => s.affinity <= 1.05).map((s) => s.p);
    const mixed: P[] = [];
    const used = new Set<string>();
    let ei = 0;
    for (const s of ranked) {
      if (used.has(s.p.id)) continue;
      if (mixed.length % 5 === 4) {
        while (ei < explore.length && used.has(explore[ei].id)) ei++;
        if (ei < explore.length) {
          mixed.push(explore[ei]);
          used.add(explore[ei].id);
          ei++;
        }
      }
      if (!used.has(s.p.id)) {
        mixed.push(s.p);
        used.add(s.p.id);
      }
    }
    pool = mixed;
  }

  return spreadCreators(pool);
}

/**
 * Creator diversity, moving posts as little as possible: each of the opening
 * cards comes from a different creator while other creators are left, and
 * after that nobody follows themselves while someone else can go next.
 * Otherwise rank order is kept, so one prolific account can't hold the top.
 * `placed` are cards already on screen ahead of `posts` (a feed keeping the
 * cards the viewer has reached): they count towards the opening, and only
 * `posts` are moved and returned.
 */
export function spreadCreators<P extends { creator: { id: string } }>(
  posts: P[],
  placed: { creator: { id: string } }[] = [],
): P[] {
  const rest = [...posts];
  const out: P[] = [];
  const opening = new Set(placed.slice(0, OPENING).map((p) => p.creator.id));
  while (rest.length) {
    const at = placed.length + out.length;
    const prev = (out[out.length - 1] ?? placed[placed.length - 1])?.creator.id;
    let i = at < OPENING ? rest.findIndex((p) => !opening.has(p.creator.id)) : -1;
    if (i < 0) i = rest.findIndex((p) => p.creator.id !== prev);
    const [post] = rest.splice(Math.max(0, i), 1);
    if (at < OPENING) opening.add(post.creator.id);
    out.push(post);
  }
  return out;
}

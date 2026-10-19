import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { moderateText, sanitizeText, containsLink } from "@/lib/moderation";

export type FeedPost = {
  id: string;
  type: "Photo" | "Video" | "Reel" | "Write";
  title: string;
  caption: string;
  category: string | null;
  industry: string | null;
  is_hd: boolean;
  views: number;
  cover_url: string;
  media_url: string | null;
  trailer_url: string | null;
  slides: string[];
  collab_brand: string | null;
  video_normalized: boolean;
  created_at: string;
  creator: {
    id: string;
    handle: string;
    display_name: string;
    avatar_url: string | null;
    verified: boolean;
  };
  likes: number;
  comments: number;
  subscribers: number;
};

const WeightList = z.array(z.tuple([z.string().max(60), z.number().finite().min(-50).max(50)])).max(20).optional().default([]);
// Per-viewer taste profile built in the browser (see src/lib/feed-taste.ts).
const TasteSchema = z.object({
  seed: z.string().max(16).optional().default(""),
  visit: z.string().max(16).optional().default(""),
  cat: WeightList,
  creator: WeightList,
  type: WeightList,
  industry: WeightList,
  seen: z.array(z.string().max(12)).max(180).optional().default([]),
});
const HomeFeedSchema = z.object({
  scope: z.enum(["home", "videos", "watch", "all"]).optional().default("home"),
  taste: TasteSchema.optional(),
});

/** Normalise a weight list to [-0.4, 1] relative to the viewer's strongest interest. */
function affinityMap(list: [string, number][]) {
  const max = Math.max(1, ...list.map(([, w]) => w));
  return new Map(list.map(([k, w]) => [k, Math.max(-0.4, Math.min(1, w / max))]));
}

function isPlayableVideoPath(value: unknown): value is string {
  return typeof value === "string" && /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i.test(value);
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

export const listPosts = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => HomeFeedSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
  let q = supabaseAdmin
    .from("posts")
    .select(
      "id,type,title,caption,category,industry,is_hd,views,watch_sessions,watch_ms,watch_completions,watch_skips,cover_url,trailer_url,slides,collab_brand,video_normalized,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified)",
    )
    .order("created_at", { ascending: false })
    .limit(400);
  if (data.scope === "home") q = q.neq("type", "Video");
  if (data.scope === "videos") q = q.eq("type", "Video");
  if (data.scope === "watch") q = q.eq("type", "Video");
  const { data: rows, error } = await q;
  if (error) {
    console.error("listPosts failed", error);
    throw new Error("Failed to load feed");
  }
  const feedRows = (data.scope === "videos" || data.scope === "watch")
    ? (rows ?? []).filter((p: { trailer_url?: string | null }) => isPlayableVideoPath(p.trailer_url))
    : (rows ?? []);

  const ids = feedRows.map((p: any) => p.id);
  const creatorIds = Array.from(new Set(feedRows.map((p: any) => p.creator?.id).filter(Boolean)));

  const [{ data: likes }, { data: comments }, { data: subs }, signed] = await Promise.all([
    supabaseAdmin.from("likes").select("post_id").in("post_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
    supabaseAdmin.from("comments").select("post_id").in("post_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
    supabaseAdmin.from("subscriptions").select("creator_id").in("creator_id", creatorIds.length ? creatorIds : ["00000000-0000-0000-0000-000000000000"]),
    signMany(feedRows.flatMap((p: any) => [p.cover_url, p.trailer_url, ...((p.slides as string[]) ?? [])])),
  ]);

  const count = <T extends { post_id?: string; creator_id?: string }>(arr: T[] | null, key: "post_id" | "creator_id") => {
    const m = new Map<string, number>();
    (arr ?? []).forEach((r) => {
      const k = (r as any)[key];
      m.set(k, (m.get(k) ?? 0) + 1);
    });
    return m;
  };
  const lm = count(likes as any, "post_id");
  const cm = count(comments as any, "post_id");
  const sm = count(subs as any, "creator_id");

  const mapped = feedRows.map((p: any): FeedPost => ({
    id: p.id,
    type: p.type,
    title: p.title,
    caption: p.caption ?? "",
    category: p.category,
    industry: p.industry,
    is_hd: !!p.is_hd,
    views: p.views ?? 0,
    cover_url: resolveMedia(p.cover_url, signed) ?? "",
    media_url: null,
    trailer_url: resolveMedia(p.trailer_url, signed),
    slides: ((p.slides as string[]) ?? []).map((s) => resolveMedia(s, signed)).filter((u): u is string => !!u),
    collab_brand: p.collab_brand,
    video_normalized: !!p.video_normalized,
    created_at: p.created_at,
    creator: p.creator ?? { id: "", handle: "creator", display_name: "Creator", avatar_url: null, verified: false },
    likes: lm.get(p.id) ?? 0,
    comments: cm.get(p.id) ?? 0,
    subscribers: sm.get(p.creator?.id) ?? 0,
  }));

  const rawStats = new Map<string, { sessions: number; ms: number; completions: number; skips: number }>(
    feedRows.map((p: any) => [
      p.id as string,
      {
        sessions: Number(p.watch_sessions ?? 0),
        ms: Number(p.watch_ms ?? 0),
        completions: Number(p.watch_completions ?? 0),
        skips: Number(p.watch_skips ?? 0),
      },
    ]),
  );

  // Ranking = quality x recency x personal affinity x novelty x rotation.
  // Watch behaviour dominates quality: content people stay to watch (long
  // average watch time, high completion, few instant skips) is boosted and
  // content people scroll past is damped. Popularity is log-scaled so one
  // viral post can't sit on top for days, and the rotation term re-rolls on
  // every visit per viewer so the feed keeps changing.
  const now = Date.now();
  const taste = data.taste;
  const catAff = affinityMap(taste?.cat ?? []);
  const creatorAff = affinityMap(taste?.creator ?? []);
  const typeAff = affinityMap(taste?.type ?? []);
  const industryAff = affinityMap(taste?.industry ?? []);
  const seenCount = new Map<string, number>();
  for (const k of taste?.seen ?? []) seenCount.set(k, (seenCount.get(k) ?? 0) + 1);
  const personal = !!taste && (catAff.size > 0 || creatorAff.size > 0);
  // One roll per visit: the browser sends a per-page-load token, so refreshes
  // during one page view agree; a server render without one rolls fresh.
  const visit = taste?.visit || crypto.randomUUID().slice(0, 8);
  const rotationSeed = `${taste?.seed ?? ""}:${visit}`;
  const seenOf = (id: string) => seenCount.get(id.replace(/-/g, "").slice(0, 10)) ?? 0;

  const scored = mapped.map((p) => {
    const ageDays = Math.max(0, (now - new Date(p.created_at).getTime()) / 86_400_000);
    const raw = rawStats.get(p.id) ?? { sessions: 0, ms: 0, completions: 0, skips: 0 };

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
      1.0 * (creatorAff.get(p.creator?.id ?? "") ?? 0) +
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

  // The opening cards rotate. Scores spread far wider than the rotation
  // term, so by score alone one strong post would lead every visit for every
  // viewer. Instead the first LEAD slots are drawn per visit from the top of
  // the ranking, preferring posts this viewer hasn't been shown, weighted by
  // rank so better work still leads more often (weighted sampling without
  // replacement: key = u^(1/w), w = 1/rank). The rest follow in score order.
  const LEAD = 3;
  const top = scored.slice(0, 20);
  const draw = (group: typeof scored) =>
    group
      .slice(0, 8)
      .map((s, rank) => ({ s, key: Math.pow(Math.max(1e-5, seededUnit(`${s.p.id}:${rotationSeed}:lead`)), rank + 1) }))
      .sort((a, b) => b.key - a.key)
      .map((c) => c.s);
  const lead = [
    ...draw(top.filter((s) => seenOf(s.p.id) === 0)),
    ...draw(top.filter((s) => seenOf(s.p.id) > 0)),
  ].slice(0, LEAD);
  const leadIds = new Set(lead.map((s) => s.p.id));
  const ranked = [...lead, ...scored.filter((s) => !leadIds.has(s.p.id))];

  // Keep discovery alive: when the feed is personalised, every 5th slot goes
  // to the best post outside the viewer's current interests so their feed
  // never collapses into one topic.
  let pool = ranked.map((s) => s.p);
  if (personal) {
    const explore = ranked.filter((s) => s.affinity <= 1.05).map((s) => s.p);
    const mixed: FeedPost[] = [];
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

  // Creator diversity: never stack the same creator back to back, so one
  // prolific account can't hold the top of the feed.
  const ordered: FeedPost[] = [];
  const held: FeedPost[] = [];
  for (const post of pool) {
    const lastCreator = ordered[ordered.length - 1]?.creator?.id;
    if (lastCreator && post.creator?.id === lastCreator) held.push(post);
    else ordered.push(post);
  }
  for (const post of held) {
    const idx = ordered.findIndex(
      (o, i) => o.creator?.id !== post.creator?.id && ordered[i + 1]?.creator?.id !== post.creator?.id,
    );
    if (idx >= 0) ordered.splice(idx + 1, 0, post);
    else ordered.push(post);
  }
  return ordered.slice(0, 80);
});


export const getPostById = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<FeedPost | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const { data: p, error } = await supabaseAdmin
      .from("posts")
      .select(
        "id,type,title,caption,category,industry,is_hd,views,cover_url,trailer_url,slides,collab_brand,video_normalized,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified)",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) {
      console.error("getPostById failed", error);
      throw new Error("Failed to load post");
    }
    if (!p) return null;
    const [{ count: likes }, { count: comments }, { count: subs }, signed] = await Promise.all([
      supabaseAdmin.from("likes").select("post_id", { count: "exact", head: true }).eq("post_id", p.id),
      supabaseAdmin.from("comments").select("post_id", { count: "exact", head: true }).eq("post_id", p.id),
      supabaseAdmin.from("subscriptions").select("creator_id", { count: "exact", head: true }).eq("creator_id", (p as any).creator?.id ?? "00000000-0000-0000-0000-000000000000"),
      signMany([p.cover_url, p.trailer_url, ...(((p as any).slides as string[]) ?? [])]),
    ]);
    return {
      id: p.id,
      type: (p as any).type,
      title: (p as any).title,
      caption: (p as any).caption ?? "",
      category: (p as any).category,
      industry: (p as any).industry,
      is_hd: !!(p as any).is_hd,
      views: (p as any).views ?? 0,
      cover_url: resolveMedia((p as any).cover_url, signed) ?? "",
      media_url: null,
      trailer_url: resolveMedia((p as any).trailer_url, signed),
      slides: (((p as any).slides as string[]) ?? []).map((s) => resolveMedia(s, signed)).filter((u): u is string => !!u),
      collab_brand: (p as any).collab_brand,
      video_normalized: !!(p as any).video_normalized,
      created_at: (p as any).created_at,
      creator: (p as any).creator ?? { id: "", handle: "creator", display_name: "Creator", avatar_url: null, verified: false },
      likes: likes ?? 0,
      comments: comments ?? 0,
      subscribers: subs ?? 0,
    };
  });




export const getPostMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ media_url: string | null; entitled: boolean }> => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const { data: post } = await supabaseAdmin
      .from("posts")
      .select("creator_id, media_url")
      .eq("id", data.post_id)
      .maybeSingle();
    if (!post) return { media_url: null, entitled: false };
    const isOwner = post.creator_id === userId;
    let entitled = isOwner;
    if (!entitled) {
      const { data: sub } = await supabaseAdmin
        .from("subscriptions")
        .select("creator_id")
        .eq("subscriber_id", userId)
        .eq("creator_id", post.creator_id)
        .maybeSingle();
      entitled = !!sub;
    }
    if (!entitled || !post.media_url) return { media_url: null, entitled };
    const signed = await signMany([post.media_url]);
    return { media_url: resolveMedia(post.media_url, signed), entitled: true };
  });

// Media fields must be relative storage paths inside the `creator-media`
// bucket — never absolute URLs. This blocks tracking-pixel / third-party
// origin injection into the public feed.
const mediaPath = z
  .string()
  .min(1)
  .max(500)
  .refine((v) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !v.startsWith("//"), {
    message: "Media must be an internal storage path, not an external URL",
  });

const CreateSchema = z.object({
  type: z.enum(["Photo", "Video", "Reel", "Write"]),
  title: z.string().min(1).max(140),
  caption: z.string().max(2000).optional().default(""),
  category: z.string().max(40).optional().nullable(),
  industry: z.string().max(40).optional().nullable(),
  is_hd: z.boolean().optional().default(false),
  cover_url: mediaPath,
  media_url: mediaPath.nullable().optional(),
  trailer_url: mediaPath.nullable().optional(),
  slides: z.array(mediaPath).max(10).optional().default([]),
  collab_brand: z.string().max(80).optional().nullable(),
  // Client sets true when the uploaded video went through the CFR-30 pipeline
  // so the background worker skips it. Non-video posts are auto-marked below.
  video_normalized: z.boolean().optional().default(false),
});


export const createPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CreateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Spam gate: no links in captions/titles/brands. This IS surfaced.
    if (containsLink(data.title) || containsLink(data.caption) || containsLink(data.collab_brand)) {
      throw new Error("Links aren't allowed in captions. Please remove URLs and try again.");
    }
    // Silent sanitization for sexual/adult terms — runs in the background so
    // the post still ships with the offending words scrubbed to ***.
    const cleanTitle = sanitizeText(data.title);
    const cleanCaption = sanitizeText(data.caption);
    const cleanBrand = sanitizeText(data.collab_brand);
    const normalized = data.type !== "Video" && data.type !== "Reel" ? true : data.video_normalized;
    const { data: row, error } = await supabase
      .from("posts")
      .insert({ ...data, title: cleanTitle, caption: cleanCaption, collab_brand: cleanBrand, video_normalized: normalized, creator_id: userId } as any)
      .select("id")
      .single();
    if (error) throw error;

    // Notify tagged creators (@handle mentions) in the caption or title.
    try {
      const text = `${data.caption ?? ""}\n${data.title ?? ""}`;
      const handles = Array.from(
        new Set(
          Array.from(text.matchAll(/@([A-Za-z0-9_.]{2,32})/g)).map((m) => m[1].toLowerCase()),
        ),
      );
      if (handles.length > 0) {
        const { data: mentioned } = await supabase
          .from("profiles")
          .select("id,handle")
          .in("handle", handles);
        const targets = (mentioned ?? []).filter((p: any) => p.id !== userId);
        if (targets.length > 0) {
          const preview = (data.caption || data.title || "").slice(0, 140);
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          await supabaseAdmin.from("notifications").insert(
            targets.map((p: any) => ({
              user_id: p.id,
              actor_id: userId,
              type: "mention",
              post_id: row.id,
              body: preview,
            })),
          );
        }
      }
    } catch (e) {
      console.error("mention notify failed", e);
    }


    return { id: row.id };
  });


// Background worker support: the creator's own client-side normalizer walks
// through un-normalized older video uploads, re-encodes them to constant
// 30fps in the browser, and swaps the storage pointer via replaceMyPostMedia.
export const nextUnnormalizedVideo = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data, error } = await supabase
      .from("posts")
      .select("id,media_url,trailer_url,cover_url")
      .eq("creator_id", userId)
      .in("type", ["Video", "Reel"])
      .eq("video_normalized", false)
      .not("media_url", "is", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return { post: null as null };
    return {
      post: {
        id: data.id as string,
        media_url: data.media_url as string,
        trailer_url: (data.trailer_url as string | null) ?? null,
        cover_url: (data.cover_url as string) ?? "",
      },
    };
  });

export const replaceMyPostMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        post_id: z.string().uuid(),
        media_url: mediaPath,
        trailer_url: mediaPath.nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: post, error: gErr } = await supabase
      .from("posts")
      .select("id,creator_id")
      .eq("id", data.post_id)
      .maybeSingle();
    if (gErr) throw gErr;
    if (!post || post.creator_id !== userId) throw new Error("Not authorized");
    const { error } = await supabase
      .from("posts")
      .update({
        media_url: data.media_url,
        trailer_url: data.trailer_url ?? data.media_url,
        video_normalized: true,
      } as any)
      .eq("id", data.post_id);
    if (error) throw error;
    return { ok: true };
  });

export const markMyPostNormalized = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await supabase
      .from("posts")
      .update({ video_normalized: true } as any)
      .eq("id", data.post_id)
      .eq("creator_id", userId);
    return { ok: true };
  });

// Community normalization: when a creator hasn't opened the app in a while,
// their un-normalized (laggy VFR) uploads sit in the feed hurting everyone.
// Any authenticated viewer's browser worker will pick up the oldest such
// video from ANY creator, re-encode it locally to CFR 30fps, upload the
// result under the helper's own storage folder (RLS-safe), and swap only
// the `trailer_url` pointer server-side. `media_url` is left intact so the
// original file is preserved for rollback and ownership stays with the
// original creator.
const COMMUNITY_CLAIM_TTL_SEC = 10 * 60; // 10 minutes to re-encode and submit


export const nextCommunityVideoToNormalize = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId, supabase } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Access gate: only active premium members may participate in community
    // normalization. This prevents non-subscribers from using the claim flow
    // to download full-resolution originals of paywalled content, since
    // premium members already have unrestricted access. profiles.is_premium is
    // the lifecycle row's mirror (true while its plan is Premium, renewal
    // window and grace included); premium_expires_at is the period end, which
    // a card renewal may pass before the payment lands, so it is not read.
    const { data: me } = await supabase
      .from("profiles")
      .select("is_premium")
      .eq("id", userId)
      .maybeSingle();
    if (!me?.is_premium) return { post: null as null };

    // Purge expired claims so their posts become claimable again.
    await supabaseAdmin
      .from("video_normalization_claims")
      .delete()
      .lt("expires_at", new Date().toISOString());

    // Only offer un-normalized Video/Reel posts that no one is currently
    // holding a claim on.
    const { data: activeClaims } = await supabaseAdmin
      .from("video_normalization_claims")
      .select("post_id");
    const excluded = (activeClaims ?? []).map((c: any) => c.post_id as string);

    let q = supabaseAdmin
      .from("posts")
      .select("id,media_url,cover_url,creator_id")
      .neq("creator_id", userId)
      .in("type", ["Video", "Reel"])
      .eq("video_normalized", false)
      .not("media_url", "is", null)
      .order("created_at", { ascending: true })
      .limit(1);
    if (excluded.length > 0) q = q.not("id", "in", `(${excluded.join(",")})`);
    const { data: post, error } = await q.maybeSingle();
    if (error) throw error;
    if (!post) return { post: null as null };

    // Look up source file size from storage metadata; used later to reject
    // submissions that couldn't possibly be a re-encode of this source.
    let sourceSize: number | null = null;
    try {
      const path = post.media_url as string;
      const slash = path.lastIndexOf("/");
      const dir = slash >= 0 ? path.slice(0, slash) : "";
      const name = slash >= 0 ? path.slice(slash + 1) : path;
      const { data: listed } = await supabaseAdmin.storage
        .from("creator-media")
        .list(dir, { search: name, limit: 1 });
      const meta = (listed ?? []).find((f: any) => f.name === name);
      sourceSize = (meta?.metadata as any)?.size ?? null;
    } catch { /* size lookup is best-effort */ }

    // Insert claim atomically. If a concurrent helper grabbed the same post
    // between the select and insert, the primary-key conflict aborts us and
    // the next poll will pick a different post.
    const { data: claim, error: cErr } = await supabaseAdmin
      .from("video_normalization_claims")
      .insert({
        post_id: post.id,
        claimed_by: userId,
        source_size: sourceSize,
        expires_at: new Date(Date.now() + COMMUNITY_CLAIM_TTL_SEC * 1000).toISOString(),
      })
      .select("claim_token")
      .single();
    if (cErr || !claim) return { post: null as null };

    // Return a short-lived signed download URL scoped to this normalization
    // job — never the raw storage path. Only active premium members reach
    // this branch (gate above), so this cannot be used to bypass the
    // subscription paywall on the creator's un-normalized master file.
    const { data: signed } = await supabaseAdmin.storage
      .from("creator-media")
      .createSignedUrl(post.media_url as string, COMMUNITY_CLAIM_TTL_SEC);
    if (!signed?.signedUrl) {
      await supabaseAdmin
        .from("video_normalization_claims")
        .delete()
        .eq("post_id", post.id);
      return { post: null as null };
    }

    return {
      post: {
        id: post.id as string,
        source_url: signed.signedUrl,
        claim_token: claim.claim_token as string,
      },
    };
  });

export const submitCommunityNormalizedMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        post_id: z.string().uuid(),
        claim_token: z.string().uuid(),
        trailer_url: mediaPath, // must live under the helper's own user folder
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { assertCommunityHelper } = await import("@/lib/community-normalize.server");
    await assertCommunityHelper(context.supabase, userId);
    if (!data.trailer_url.startsWith(`${userId}/`)) {
      throw new Error("Normalized media must be uploaded to your own folder");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Verify the caller actually holds an active claim on this exact post.
    const { data: claim } = await supabaseAdmin
      .from("video_normalization_claims")
      .select("post_id, claimed_by, claim_token, expires_at, source_size")
      .eq("post_id", data.post_id)
      .maybeSingle();
    if (!claim || claim.claimed_by !== userId || claim.claim_token !== data.claim_token) {
      throw new Error("No active claim for this post");
    }
    if (new Date(claim.expires_at as string).getTime() < Date.now()) {
      await supabaseAdmin.from("video_normalization_claims").delete().eq("post_id", data.post_id);
      throw new Error("Claim expired");
    }

    // Sanity-check the submitted file: it must exist under the caller's
    // folder, its byte size must be within a plausible re-encode range
    // (0.1x–2x of the source), and the first bytes must be a recognized
    // video container. Together these bind the trailer_url update to a
    // real re-encode of a real video and stop a claim holder from pointing
    // the field at unrelated content (defacement).
    try {
      const path = data.trailer_url;
      const slash = path.lastIndexOf("/");
      const dir = slash >= 0 ? path.slice(0, slash) : "";
      const name = slash >= 0 ? path.slice(slash + 1) : path;
      const { data: listed } = await supabaseAdmin.storage
        .from("creator-media")
        .list(dir, { search: name, limit: 1 });
      const meta = (listed ?? []).find((f: any) => f.name === name);
      const outSize = (meta?.metadata as any)?.size ?? null;
      const outMime = String((meta?.metadata as any)?.mimetype ?? "").toLowerCase();
      if (outSize == null) throw new Error("Submitted file not found");
      if (!outMime.startsWith("video/")) {
        throw new Error("Submitted file is not a video");
      }
      const src = (claim.source_size as number | null) ?? null;
      if (src != null && src > 0) {
        if (outSize < Math.max(4096, Math.floor(src * 0.1)) || outSize > src * 2) {
          throw new Error("Submitted file size is outside the plausible re-encode range");
        }
      }
      // Verify container magic bytes by downloading the first 32 bytes.
      const { data: head } = await supabaseAdmin.storage
        .from("creator-media")
        .createSignedUrl(path, 60);
      if (!head?.signedUrl) throw new Error("Could not verify submitted file");
      const resp = await fetch(head.signedUrl, { headers: { Range: "bytes=0-31" } });
      if (!resp.ok && resp.status !== 206) throw new Error("Could not fetch submitted file header");
      const buf = new Uint8Array(await resp.arrayBuffer());
      const isMp4 =
        buf.length >= 12 &&
        buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70; // 'ftyp'
      const isWebm =
        buf.length >= 4 &&
        buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3; // EBML
      if (!isMp4 && !isWebm) {
        throw new Error("Submitted file is not a recognized video container");
      }
    } catch (e) {
      // Release the claim so the post can be retried by another helper.
      await supabaseAdmin.from("video_normalization_claims").delete().eq("post_id", data.post_id);
      throw e;
    }

    const { data: post, error: gErr } = await supabaseAdmin
      .from("posts")
      .select("id,video_normalized,type")
      .eq("id", data.post_id)
      .maybeSingle();
    if (gErr) throw gErr;
    if (!post) throw new Error("Post not found");
    if (post.video_normalized) {
      await supabaseAdmin.from("video_normalization_claims").delete().eq("post_id", data.post_id);
      return { ok: true, skipped: true };
    }
    if (post.type !== "Video" && post.type !== "Reel") {
      await supabaseAdmin.from("video_normalization_claims").delete().eq("post_id", data.post_id);
      return { ok: true, skipped: true };
    }
    const { error } = await supabaseAdmin
      .from("posts")
      .update({ trailer_url: data.trailer_url, video_normalized: true } as any)
      .eq("id", data.post_id);
    if (error) throw error;
    await supabaseAdmin.from("video_normalization_claims").delete().eq("post_id", data.post_id);
    return { ok: true };
  });

export const markCommunityVideoUnprocessable = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ post_id: z.string().uuid(), claim_token: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { assertCommunityHelper } = await import("@/lib/community-normalize.server");
    await assertCommunityHelper(context.supabase, userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: claim } = await supabaseAdmin
      .from("video_normalization_claims")
      .select("claimed_by, claim_token, expires_at")
      .eq("post_id", data.post_id)
      .maybeSingle();
    if (!claim || claim.claimed_by !== userId || claim.claim_token !== data.claim_token) {
      throw new Error("No active claim for this post");
    }
    if (new Date(claim.expires_at as string).getTime() < Date.now()) {
      await supabaseAdmin.from("video_normalization_claims").delete().eq("post_id", data.post_id);
      throw new Error("Claim expired");
    }
    await supabaseAdmin
      .from("posts")
      .update({ video_normalized: true } as any)
      .eq("id", data.post_id)
      .eq("video_normalized", false);
    await supabaseAdmin
      .from("video_normalization_claims")
      .delete()
      .eq("post_id", data.post_id);
    return { ok: true };
  });

export const deletePost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: post, error: gErr } = await supabase
      .from("posts")
      .select("id,creator_id")
      .eq("id", data.post_id)
      .maybeSingle();
    if (gErr) throw gErr;
    if (!post || post.creator_id !== userId) throw new Error("Not authorized");
    const { error } = await supabase.from("posts").delete().eq("id", data.post_id);
    if (error) throw error;
    return { ok: true };
  });

export const toggleLike = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: existing } = await supabase
      .from("likes")
      .select("post_id")
      .eq("user_id", userId)
      .eq("post_id", data.post_id)
      .maybeSingle();
    if (existing) {
      await supabase.from("likes").delete().eq("user_id", userId).eq("post_id", data.post_id);
      return { liked: false };
    }
    await supabase.from("likes").insert({ user_id: userId, post_id: data.post_id });
    // Notify post owner
    try {
      const { data: post } = await supabase.from("posts").select("creator_id").eq("id", data.post_id).maybeSingle();
      if (post?.creator_id && post.creator_id !== userId) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin.from("notifications").insert({
          user_id: post.creator_id, actor_id: userId, type: "like", post_id: data.post_id,
        });
      }
    } catch (e) { console.error("like notify failed", e); }
    return { liked: true };
  });

export const toggleSubscribe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ creator_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: existing } = await supabase
      .from("subscriptions")
      .select("creator_id")
      .eq("subscriber_id", userId)
      .eq("creator_id", data.creator_id)
      .maybeSingle();
    if (existing) {
      await supabase.from("subscriptions").delete().eq("subscriber_id", userId).eq("creator_id", data.creator_id);
      return { subscribed: false };
    }
    await supabase.from("subscriptions").insert({ subscriber_id: userId, creator_id: data.creator_id });
    if (data.creator_id !== userId) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin.from("notifications").insert({
          user_id: data.creator_id, actor_id: userId, type: "subscribe",
        });
      } catch (e) { console.error("subscribe notify failed", e); }
    }
    return { subscribed: true };
  });

export const toggleSave = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: existing } = await (supabase as any)
      .from("saves")
      .select("post_id")
      .eq("user_id", userId)
      .eq("post_id", data.post_id)
      .maybeSingle();
    if (existing) {
      await (supabase as any).from("saves").delete().eq("user_id", userId).eq("post_id", data.post_id);
      return { saved: false };
    }
    await (supabase as any).from("saves").insert({ user_id: userId, post_id: data.post_id });
    return { saved: true };
  });

export const addComment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      post_id: z.string().uuid(),
      body: z.string().min(1).max(1000),
      parent_id: z.string().uuid().nullable().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Comments can't contain links — hard spam gate.
    if (containsLink(data.body)) {
      throw new Error("Links aren't allowed in comments.");
    }
    // Silent scrub of sexual/adult terms; the comment still posts.
    const cleanBody = sanitizeText(data.body);
    const { error } = await supabase.from("comments").insert({
      post_id: data.post_id,
      user_id: userId,
      body: cleanBody,
      parent_id: data.parent_id ?? null,
    } as any);
    if (error) throw error;
    // Notifications: post owner + parent comment author (if reply)
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const preview = cleanBody.slice(0, 140);
      const recipients = new Set<string>();
      const { data: post } = await supabase.from("posts").select("creator_id").eq("id", data.post_id).maybeSingle();
      if (post?.creator_id && post.creator_id !== userId) recipients.add(post.creator_id);
      if (data.parent_id) {
        const { data: parent } = await supabase.from("comments").select("user_id").eq("id", data.parent_id).maybeSingle();
        if (parent?.user_id && parent.user_id !== userId) recipients.add(parent.user_id);
      }
      if (recipients.size > 0) {
        await supabaseAdmin.from("notifications").insert(
          Array.from(recipients).map((uid) => ({
            user_id: uid, actor_id: userId, type: "comment", post_id: data.post_id, body: preview,
          })),
        );
      }
    } catch (e) { console.error("comment notify failed", e); }
    return { ok: true };
  });


export const toggleCommentLike = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ comment_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing } = await supabaseAdmin
      .from("comment_likes" as any)
      .select("comment_id")
      .eq("user_id", userId)
      .eq("comment_id", data.comment_id)
      .maybeSingle();
    if (existing) {
      await supabaseAdmin.from("comment_likes" as any).delete().eq("user_id", userId).eq("comment_id", data.comment_id);
      return { liked: false };
    }
    await supabaseAdmin.from("comment_likes" as any).insert({ user_id: userId, comment_id: data.comment_id });
    return { liked: true };
  });

export type FeedComment = {
  id: string;
  body: string;
  created_at: string;
  parent_id: string | null;
  like_count: number;
  liked_by_me: boolean;
  user: { id: string; handle: string; display_name: string; avatar_url: string | null; verified: boolean };
};

export const listComments = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ post_id: z.string().uuid(), viewer_id: z.string().uuid().nullable().optional() }).parse(d),
  )
  .handler(async ({ data }): Promise<FeedComment[]> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin
      .from("comments")
      .select("id,body,created_at,user_id,parent_id" as any)
      .eq("post_id", data.post_id)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      console.error("listComments failed", error);
      throw new Error("Failed to load comments");
    }

    const comments = ((rows ?? []) as unknown) as Array<{ id: string; body: string; created_at: string; user_id: string; parent_id: string | null }>;
    const userIds = Array.from(new Set(comments.map((r) => r.user_id).filter((id): id is string => typeof id === "string")));
    const commentIds = comments.map((c) => c.id);

    const profilesById = new Map<string, { handle: string | null; display_name: string | null; avatar_url: string | null; verified: boolean }>();
    const likeCountByComment = new Map<string, number>();
    const likedByMe = new Set<string>();
    const viewerId = data.viewer_id ?? null;

    await Promise.all([
      userIds.length > 0
        ? supabaseAdmin
            .from("profiles")
            .select("id,handle,display_name,avatar_url,verified")
            .in("id", userIds)
            .then(({ data: profiles }) => {
              (profiles ?? []).forEach((p: any) => {
                profilesById.set(p.id, {
                  handle: p.handle,
                  display_name: p.display_name,
                  avatar_url: p.avatar_url,
                  verified: !!p.verified,
                });
              });
            })
        : Promise.resolve(),
      commentIds.length > 0
        ? supabaseAdmin
            .from("comment_likes" as any)
            .select("comment_id,user_id")
            .in("comment_id", commentIds)
            .then(({ data: likes }: any) => {
              (likes ?? []).forEach((l: any) => {
                likeCountByComment.set(l.comment_id, (likeCountByComment.get(l.comment_id) ?? 0) + 1);
                if (viewerId && l.user_id === viewerId) likedByMe.add(l.comment_id);
              });
            })
        : Promise.resolve(),
    ]);

    return comments.map((r) => {
      const profile = profilesById.get(r.user_id);
      const displayName = profile?.display_name?.trim() || profile?.handle?.trim() || "User";
      return {
        id: r.id,
        body: r.body,
        created_at: r.created_at,
        parent_id: r.parent_id ?? null,
        like_count: likeCountByComment.get(r.id) ?? 0,
        liked_by_me: likedByMe.has(r.id),
        user: {
          id: r.user_id,
          handle: profile?.handle?.trim() || "user",
          display_name: displayName,
          avatar_url: profile?.avatar_url ?? null,
          verified: profile?.verified ?? false,
        },
      };
    });
  });

export const myProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    // Internal columns (notif_*, accepted_*_at, disabled) are revoked from
    // the `authenticated` role to prevent cross-user reads. The caller is
    // verified as the owner by `requireSupabaseAuth`, so we use the admin
    // client to load the full row for self only.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.from("profiles").select("*").eq("id", userId).single();
    if (error) throw error;
    const { data: brandIdentity } = await supabaseAdmin
      .from("brand_identities")
      .select("brand_username")
      .eq("user_id", userId)
      .maybeSingle();
    const [{ count: postCount }, { count: subCount }, { count: followerCount }] = await Promise.all([
      supabase.from("posts").select("id", { count: "exact", head: true }).eq("creator_id", userId),
      supabase.from("subscriptions").select("creator_id", { count: "exact", head: true }).eq("creator_id", userId),
      supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", userId),
    ]);
    return {
      profile: { ...data, is_brand: !!brandIdentity },
      postCount: postCount ?? 0,
      subscriberCount: subCount ?? 0,
      followerCount: followerCount ?? 0,
    };
  });

export const myPosts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const { data, error } = await supabase
      .from("posts")
      .select("id,type,title,cover_url,collab_brand,created_at")
      .eq("creator_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("myPosts failed", error);
      throw new Error("Failed to load posts");
    }
    const signed = await signMany((data ?? []).map((p: any) => p.cover_url));
    return (data ?? []).map((p: any) => ({ ...p, cover_url: resolveMedia(p.cover_url, signed) ?? "" }));
  });

export const myInteractions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const [{ data: likes }, { data: subs }, { data: follows }, savesRes] = await Promise.all([
      supabase.from("likes").select("post_id").eq("user_id", userId),
      supabase.from("subscriptions").select("creator_id").eq("subscriber_id", userId),
      supabase.from("follows").select("following_id").eq("follower_id", userId),
      (supabase as any).from("saves").select("post_id").eq("user_id", userId),
    ]);
    return {
      likedPostIds: (likes ?? []).map((r: any) => r.post_id as string),
      subscribedCreatorIds: (subs ?? []).map((r: any) => r.creator_id as string),
      followingIds: (follows ?? []).map((r: any) => r.following_id as string),
      savedPostIds: ((savesRes?.data as any[]) ?? []).map((r: any) => r.post_id as string),
    };
  });

export const checkHandleAvailable = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ handle: z.string().min(3).max(24).regex(/^[a-z0-9_]+$/) }).parse(d),
  )
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .ilike("handle", data.handle)
      .maybeSingle();
    return { available: !row };
  });

export type SearchResults = {
  creators: Array<{ id: string; handle: string; display_name: string; avatar_url: string | null; verified: boolean }>;
  posts: FeedPost[];
};

export const searchAll = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ q: z.string().min(1).max(80) }).parse(d))
  .handler(async ({ data }): Promise<SearchResults> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const q = data.q.trim();
    // Strip PostgREST filter special chars so a crafted `q` can't inject
    // extra `.or()` clauses (comma = OR separator; `.`, `(`, `)` structure
    // column.op.value / and(...) groups). Also strip ilike wildcards.
    const safe = q.replace(/[%_,.()"*\\]/g, "").slice(0, 80);
    if (!safe) {
      return { creators: [], posts: [] };
    }
    const like = `%${safe}%`;

    const [{ data: creators }, { data: postRows }] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id,handle,display_name,avatar_url,verified")
        .or(`handle.ilike.${like},display_name.ilike.${like}`)
        .limit(20),
      supabaseAdmin
        .from("posts")
        .select(
          "id,type,title,caption,category,industry,is_hd,views,cover_url,trailer_url,slides,collab_brand,video_normalized,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified)",
        )
        .or(`title.ilike.${like},caption.ilike.${like},category.ilike.${like},industry.ilike.${like},collab_brand.ilike.${like}`)
        .order("created_at", { ascending: false })
        .limit(40),
    ]);

    const rows = postRows ?? [];
    const signed = await signMany(rows.flatMap((p: any) => [p.cover_url, p.trailer_url, ...((p.slides as string[]) ?? [])]));
    const posts: FeedPost[] = rows.map((p: any) => ({
      id: p.id,
      type: p.type,
      title: p.title,
      caption: p.caption ?? "",
      category: p.category,
      industry: p.industry,
      is_hd: !!p.is_hd,
      views: p.views ?? 0,
      cover_url: resolveMedia(p.cover_url, signed) ?? "",
      media_url: null,
      trailer_url: resolveMedia(p.trailer_url, signed),
      slides: ((p.slides as string[]) ?? []).map((s: string) => resolveMedia(s, signed)).filter((u: string | null): u is string => !!u),
      collab_brand: p.collab_brand,
      video_normalized: !!p.video_normalized,
      created_at: p.created_at,
      creator: p.creator ?? { id: "", handle: "creator", display_name: "Creator", avatar_url: null, verified: false },
      likes: 0,
      comments: 0,
      subscribers: 0,
    }));
    return { creators: creators ?? [], posts };
  });

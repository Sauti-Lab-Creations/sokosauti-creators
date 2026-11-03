import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { escapeLike } from "@/lib/likeEscape";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { moderateText, sanitizeText, containsLink } from "@/lib/moderation";
import { rankFeed, type WatchStats } from "@/lib/feed-rank";
import { cookieTops, TOPS_COOKIE } from "@/lib/feed-taste";
import { LOCATION_ENABLED, MEDIA_SHAPE_ENABLED } from "@/components/create/flags";
import {
  CAPTION_ERROR_MESSAGE,
  captionEditCode,
  DELETE_ERROR_MESSAGE,
  deleteErrorCode,
  MAX_CAPTION_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_DURATION_MS,
  MAX_LOCATION_LENGTH,
  MAX_MEDIA_SIDE,
  MAX_TITLE_LENGTH,
} from "@/lib/posts.shared";
import type { PaidLabel } from "@/lib/paidLabel";
import { badgeCreator, showsVerifiedBadge, withBadge } from "@/lib/verifiedBadge";
import type { DeleteOutcome, OwnerBooking } from "@/lib/booked-posts.server";
import { UserFacingError } from "@/lib/userFacingError";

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
  /** The creator's own brand text. Shown only through `paid` (kept for open tabs of older builds). */
  collab_brand: string | null;
  /**
   * What the post says about money (src/lib/paidLabel.ts): booked (server-verified, from
   * post_bookings), a Brand deal (the creator's own text) or nothing. Absent from an older server.
   */
  paid?: PaidLabel;
  /** Where the post was made ("Nairobi"); null until LOCATION_ENABLED (migration 0020). */
  location?: string | null;
  /**
   * The posted file's pixel size and a Reel's or Video's length (migration 0025): null for older
   * posts, and absent while MEDIA_SHAPE_ENABLED is off. Surfaces measure the media on load without
   * them.
   */
  media_width?: number | null;
  media_height?: number | null;
  duration_ms?: number | null;
  /** When the caption was last edited (Edit caption, 3.7); null or absent: never, or unknown. */
  caption_edited_at?: string | null;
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
  // Cards that opened the viewer's recent loads: [post key, creator id], newest first.
  tops: z.array(z.tuple([z.string().max(12), z.string().max(60)])).max(5).optional().default([]),
});
const HomeFeedSchema = z.object({
  scope: z.enum(["home", "videos", "watch", "all"]).optional().default("home"),
  taste: TasteSchema.optional(),
});

/** Migration 0025's columns, named in reads only while MEDIA_SHAPE_ENABLED. */
export const MEDIA_SHAPE_COLUMNS = "media_width,media_height,duration_ms,caption_edited_at";

/**
 * The posts columns a feed card reads, with its creator: listPosts (with the watch stats the ranker
 * reads), getPostById and searchAll. posts.location exists only once migration 0020 is applied, so
 * it is named only while LOCATION_ENABLED is on; 0025's columns (applied 3 Nov 2026) only while
 * MEDIA_SHAPE_ENABLED, their kill switch, is on.
 */
export function feedPostColumns(opts: { watchStats?: boolean } = {}): string {
  return [
    "id,type,title,caption,category,industry,is_hd,views",
    ...(opts.watchStats ? ["watch_sessions,watch_ms,watch_completions,watch_skips"] : []),
    "cover_url,trailer_url,slides,collab_brand",
    ...(LOCATION_ENABLED ? ["location"] : []),
    ...(MEDIA_SHAPE_ENABLED ? [MEDIA_SHAPE_COLUMNS] : []),
    "video_normalized,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified,is_premium)",
  ].join(",");
}

/** A row's 0025 values as a FeedPost carries them: present only while MEDIA_SHAPE_ENABLED. */
export function mediaShapeOf(row: {
  media_width?: number | null;
  media_height?: number | null;
  duration_ms?: number | null;
  caption_edited_at?: string | null;
}): Pick<FeedPost, "media_width" | "media_height" | "duration_ms" | "caption_edited_at"> {
  if (!MEDIA_SHAPE_ENABLED) return {};
  return {
    media_width: row.media_width ?? null,
    media_height: row.media_height ?? null,
    duration_ms: row.duration_ms ?? null,
    caption_edited_at: row.caption_edited_at ?? null,
  };
}

/**
 * A posts row as feedPostColumns reads it. A column list built at runtime can't be typed by
 * supabase-js's select parser, so the selects name this row type.
 */
type FeedPostRow = {
  id: string;
  type: FeedPost["type"];
  title: string;
  caption: string | null;
  category: string | null;
  industry: string | null;
  is_hd: boolean;
  views: number;
  cover_url: string;
  trailer_url: string | null;
  slides: string[] | null;
  collab_brand: string | null;
  location?: string | null;
  media_width?: number | null;
  media_height?: number | null;
  duration_ms?: number | null;
  caption_edited_at?: string | null;
  video_normalized: boolean;
  created_at: string;
  creator: FeedPost["creator"] | null;
  watch_sessions?: number;
  watch_ms?: number;
  watch_completions?: number;
  watch_skips?: number;
};

/**
 * The posts' labels (src/lib/booked-posts.server.ts labelsFor). A post_bookings that can't be read
 * (migration 0021 not applied, or a failed read) leaves only the creators' own Brand deal labels.
 */
async function paidLabels(
  posts: Array<{
    id: string;
    collab_brand: string | null;
    creator_id?: string | null;
    creator?: { id?: string | null } | null;
  }>,
): Promise<Map<string, PaidLabel>> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { labelsFor } = await import("@/lib/booked-posts.server");
  return await labelsFor(supabaseAdmin as unknown as SupabaseClient, posts);
}

function isPlayableVideoPath(value: unknown): value is string {
  return typeof value === "string" && /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i.test(value);
}

export const listPosts = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => HomeFeedSchema.parse(d ?? {}))
  .handler(async ({ data }) => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
  let q = supabaseAdmin
    .from("posts")
    .select<string, FeedPostRow>(feedPostColumns({ watchStats: true }))
    .order("created_at", { ascending: false })
    .limit(400);
  if (data.scope === "home") q = q.neq("type", "Video");
  if (data.scope === "videos") q = q.eq("type", "Video");
  if (data.scope === "watch") q = q.eq("type", "Video");
  const { data: rows, error } = await q;
  if (error) {
    console.error("listPosts failed", error);
    throw new UserFacingError("Failed to load feed", "unavailable");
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
  const labels = await paidLabels(feedRows);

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
    paid: labels.get(p.id) ?? null,
    location: p.location ?? null,
    ...mediaShapeOf(p),
    video_normalized: !!p.video_normalized,
    created_at: p.created_at,
    creator: badgeCreator(p.creator),
    likes: lm.get(p.id) ?? 0,
    comments: cm.get(p.id) ?? 0,
    subscribers: sm.get(p.creator?.id) ?? 0,
  }));

  const rawStats = new Map<string, WatchStats>(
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

  // Ranking lives in src/lib/feed-rank.ts. A server render carries no
  // profile, so it ranks for everyone, but it does get the cards the viewer's
  // recent loads opened on from the cookie the browser mirrors them into, so
  // the first card a refresh paints switches too. Without a per-load token
  // from the browser the rotation rolls fresh.
  const taste = data.taste ?? TasteSchema.parse({ tops: cookieTops(getCookie(TOPS_COOKIE)) });
  const ranked = rankFeed({
    posts: mapped,
    stats: rawStats,
    taste: {
      ...taste,
      visit: taste.visit || crypto.randomUUID().slice(0, 8),
      // The top history belongs to the home feed; other feeds don't steer by it.
      tops: data.scope === "home" ? taste.tops : [],
    },
    now: Date.now(),
  });
  return ranked.slice(0, 80);
});


export const getPostById = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<FeedPost | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const { data: p, error } = await supabaseAdmin
      .from("posts")
      .select<string, FeedPostRow>(feedPostColumns())
      .eq("id", data.id)
      .maybeSingle();
    if (error) {
      console.error("getPostById failed", error);
      throw new UserFacingError("Failed to load post", "unavailable");
    }
    if (!p) return null;
    const [{ count: likes }, { count: comments }, { count: subs }, signed] = await Promise.all([
      supabaseAdmin.from("likes").select("post_id", { count: "exact", head: true }).eq("post_id", p.id),
      supabaseAdmin.from("comments").select("post_id", { count: "exact", head: true }).eq("post_id", p.id),
      supabaseAdmin.from("subscriptions").select("creator_id", { count: "exact", head: true }).eq("creator_id", (p as any).creator?.id ?? "00000000-0000-0000-0000-000000000000"),
      signMany([p.cover_url, p.trailer_url, ...(((p as any).slides as string[]) ?? [])]),
    ]);
    const labels = await paidLabels([p]);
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
      paid: labels.get(p.id) ?? null,
      location: p.location ?? null,
      ...mediaShapeOf(p),
      video_normalized: !!(p as any).video_normalized,
      created_at: (p as any).created_at,
      creator: badgeCreator((p as any).creator),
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

const CreateFields = z.object({
  // Made on the phone when the composer opens and sent with every retry: the post's id, so a retry
  // after a lost response never makes a second post (src/lib/posts.server.ts).
  id: z.string().uuid().optional(),
  type: z.enum(["Photo", "Video", "Reel", "Write"]),
  title: z.string().min(1).max(MAX_TITLE_LENGTH),
  caption: z.string().max(MAX_CAPTION_LENGTH).optional().default(""),
  category: z.string().max(40).optional().nullable(),
  industry: z.string().max(40).optional().nullable(),
  is_hd: z.boolean().optional().default(false),
  cover_url: mediaPath,
  media_url: mediaPath.nullable().optional(),
  trailer_url: mediaPath.nullable().optional(),
  slides: z.array(mediaPath).max(10).optional().default([]),
  collab_brand: z.string().max(80).optional().nullable(),
  // Client sets true when the uploaded video went through the CFR-30 pipeline
  // so the background worker skips it. Non-video posts are auto-marked by
  // createPostForUser.
  video_normalized: z.boolean().optional().default(false),
  // Where the post was made ("Westlands"). Saved only while LOCATION_ENABLED (migration 0020);
  // accepted and dropped before that.
  location: z.string().trim().min(1).max(MAX_LOCATION_LENGTH).nullable().optional(),
  // The posted file's pixel size (sent together) and a Reel's or Video's length after any trim
  // (create-v3 7). Saved and checked only while MEDIA_SHAPE_ENABLED (migration 0025); accepted and
  // dropped while it is off. Older clients send none.
  media_width: z.number().int().min(1).max(MAX_MEDIA_SIDE).nullable().optional(),
  media_height: z.number().int().min(1).max(MAX_MEDIA_SIDE).nullable().optional(),
  duration_ms: z.number().int().min(0).max(MAX_DURATION_MS).nullable().optional(),
  // A post for a brand booking (the create flow's brand work): SokoSauti confirms the booking and
  // names the brand, and the post carries the verified label (src/lib/posts.server.ts).
  booking_id: z.string().uuid().optional(),
  content_type: z.enum(["photo", "reel", "video", "post"]).optional(),
});

export const CreateSchema = CreateFields.refine((d) => !d.booking_id || !!d.content_type, {
  message: "A booked post needs its content type",
  path: ["content_type"],
}).refine((d) => (d.media_width == null) === (d.media_height == null), {
  message: "A post's width and height are sent together",
  path: ["media_height"],
});

/** createPost's input after parsing. */
export type CreatePostInput = z.infer<typeof CreateSchema>;

// Answers { id }, or { id, duplicate: true } when a retry finds the post its id already made
// (src/lib/posts.server.ts).
export const createPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CreateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { createPostForUser } = await import("@/lib/posts.server");
    return await createPostForUser(context.supabase, context.userId, data);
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
    if (!post || post.creator_id !== userId)
      throw new UserFacingError("Not authorized", "forbidden");
    const { error } = await supabase
      .from("posts")
      .update({
        media_url: data.media_url,
        trailer_url: data.trailer_url ?? data.media_url,
        video_normalized: true,
      } as any)
      .eq("id", data.post_id);
    if (error) {
      // A booked post the brand already approved keeps the file it reviewed (migration 0021's
      // guard): the post is marked done so the worker doesn't re-encode it again, and the new file
      // goes.
      if (!/booked_post_locked/.test(error.message ?? "")) throw error;
      await supabase
        .from("posts")
        .update({ video_normalized: true })
        .eq("id", data.post_id)
        .eq("video_normalized", false);
      if (new RegExp(`^${userId}/\\d+-norm\\.mp4$`).test(data.media_url)) {
        await supabase.storage.from("creator-media").remove([data.media_url]);
      }
      return { ok: true, kept: true };
    }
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

// Never refused for a booked post (AD-SPEC O3): it is deleted by the server and SokoSauti is told
// (before the brand approved it, the delivery is withdrawn and its slot reopens; after, the post
// goes and the brand can still save and run the version it approved). Any other post is deleted as
// before, and its files are queued for clean-up (create-v3 3.6, DELETE_POST_FILES). A suspended
// account is refused on every post; a post that is already gone answers `gone`. A failure is thrown
// as its code only (DeleteErrorCode: account_suspended, not_authorized, failed).
export const deletePost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: true } & DeleteOutcome> => {
    const { supabase, userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { deletePostForUser } = await import("@/lib/posts.server");
    const { withdrawDeliverableFor } = await import("@/lib/collab.server");
    try {
      const outcome = await deletePostForUser(
        supabase as unknown as SupabaseClient,
        supabaseAdmin as unknown as SupabaseClient,
        userId,
        data.post_id,
        withdrawDeliverableFor,
      );
      return { ok: true, ...outcome };
    } catch (e) {
      const code = deleteErrorCode(e);
      if (code === "failed") console.error("deletePost failed", data.post_id, e);
      // The code rides on the error (the Delete sheet picks its words by it); the message is ours.
      throw new UserFacingError(DELETE_ERROR_MESSAGE[code], code);
    }
  });

/** What Post options and the Delete sheet need about the owner's post (create-v3 3.6). */
export type PostManageInfo = {
  /** Photo, Reel, Video or Write; a carousel is a Photo with slideCount above 1. */
  kind: FeedPost["type"];
  slideCount: number;
  /** The caption as stored (Edit caption starts from it). */
  caption: string;
  likes: number;
  comments: number;
  createdAt: string;
  /** A small signed thumbnail of the cover, or null. */
  coverThumb: string | null;
  paid: PaidLabel;
  booking: OwnerBooking | null;
  /** The brand's ad rights; null until the creators side of phase 2 exposes them (spec 3.6). */
  adTerms: { rightsUntil: string | null; paidOut: boolean } | null;
};

/**
 * Prefetched as Post options opens: the counts, the label and the booking (ownerBookings, from this
 * app's row; the Delete sheet checks a live booking with SokoSauti itself through myPostBooking).
 * Owner only (not_authorized); a post that is gone answers { gone: true }.
 */
export const getPostManageInfo = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<PostManageInfo | { gone: true }> => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const { ownerBookings } = await import("@/lib/booked-posts.server");
    const { thumb } = await import("@/lib/media/thumb");
    const { data: p, error } = await supabaseAdmin
      .from("posts")
      .select("id,creator_id,type,caption,cover_url,slides,collab_brand,created_at")
      .eq("id", data.post_id)
      .maybeSingle();
    if (error) {
      console.error("getPostManageInfo failed", error);
      throw new Error("failed");
    }
    if (!p) return { gone: true };
    if (p.creator_id !== userId) throw new Error("not_authorized");
    const [{ count: likes }, { count: comments }, signed, labels, bookings] = await Promise.all([
      supabaseAdmin
        .from("likes")
        .select("post_id", { count: "exact", head: true })
        .eq("post_id", p.id),
      supabaseAdmin
        .from("comments")
        .select("post_id", { count: "exact", head: true })
        .eq("post_id", p.id),
      signMany([p.cover_url]),
      paidLabels([{ id: p.id, collab_brand: p.collab_brand, creator_id: userId }]),
      ownerBookings(supabaseAdmin as unknown as SupabaseClient, userId, [p.id]),
    ]);
    const slides = (p as { slides?: string[] | null }).slides;
    return {
      kind: p.type as FeedPost["type"],
      slideCount: Array.isArray(slides) ? slides.length : 0,
      caption: (p as { caption?: string | null }).caption ?? "",
      likes: likes ?? 0,
      comments: comments ?? 0,
      createdAt: p.created_at,
      coverThumb: thumb(resolveMedia(p.cover_url, signed), 120) ?? null,
      paid: labels.get(p.id) ?? null,
      booking: bookings.get(p.id) ?? null,
      adTerms: null,
    };
  });

// Edit caption (create-v3 3.7, CAPTION_EDIT): the owner's caption and the title made from it,
// through their own session (src/lib/posts.server.ts updateCaptionForUser). A failure is thrown as
// a UserFacingError carrying its code (CaptionEditCode: links, account_suspended, not_authorized,
// gone, booked_post_locked, failed) with the sentence in CAPTION_ERROR_MESSAGE.
export const updatePostCaption = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ post_id: z.string().uuid(), caption: z.string().max(MAX_CAPTION_LENGTH) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { updateCaptionForUser } = await import("@/lib/posts.server");
    try {
      return await updateCaptionForUser(
        context.supabase as unknown as SupabaseClient,
        context.userId,
        data,
      );
    } catch (e) {
      const code = captionEditCode(e);
      if (code === "failed") console.error("updatePostCaption failed", data.post_id, e);
      // Our sentence with its code: a plain Error would be replaced at the error boundary, and the
      // sheet would lose the code it picks its words by (locked, gone, suspended, not yours).
      throw new UserFacingError(CAPTION_ERROR_MESSAGE[code], code);
    }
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
    z
      .object({
        post_id: z.string().uuid(),
        body: z.string().min(1).max(MAX_COMMENT_LENGTH),
        parent_id: z.string().uuid().nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // Comments can't contain links — hard spam gate.
    if (containsLink(data.body)) {
      throw new UserFacingError("Links aren't allowed in comments.", "invalid");
    }
    // Silent scrub of sexual/adult terms; the comment still posts.
    const cleanBody = sanitizeText(data.body);
    const { error } = await supabase.from("comments").insert({
      post_id: data.post_id,
      user_id: userId,
      body: cleanBody,
      parent_id: data.parent_id ?? null,
    } as any);
    if (error) {
      // 0018's suspension guard, a policy or a key: the database's words go to the log (C39).
      if (/account_suspended/.test(error.message ?? "")) {
        throw new UserFacingError(
          "Your account is suspended, so you can't comment right now.",
          "suspended",
        );
      }
      console.error("addComment failed", error);
      throw new Error("comment insert failed");
    }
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
      throw new UserFacingError("Failed to load comments", "unavailable");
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
            .select("id,handle,display_name,avatar_url,verified,is_premium")
            .in("id", userIds)
            .then(({ data: profiles }) => {
              (profiles ?? []).forEach((p: any) => {
                profilesById.set(p.id, {
                  handle: p.handle,
                  display_name: p.display_name,
                  avatar_url: p.avatar_url,
                  verified: showsVerifiedBadge(p),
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
    // One definition of a brand for every surface (AGENTS.md): the rule /billing and the listing
    // push use, `brand_identities` or the `user_roles` role `brand`. A failed read labels the
    // account a creator, as before.
    const { accountKind } = await import("@/lib/account-kind.server");
    const isBrand = await accountKind(supabaseAdmin as unknown as SupabaseClient, userId).then(
      (kind) => kind === "brand",
      () => false,
    );
    const [{ count: postCount }, { count: subCount }, { count: followerCount }] = await Promise.all([
      supabase.from("posts").select("id", { count: "exact", head: true }).eq("creator_id", userId),
      supabase.from("subscriptions").select("creator_id", { count: "exact", head: true }).eq("creator_id", userId),
      supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", userId),
    ]);
    return {
      profile: { ...data, is_brand: isBrand },
      postCount: postCount ?? 0,
      subscriberCount: subCount ?? 0,
      followerCount: followerCount ?? 0,
    };
  });

/** One of the creator's own posts, for the Account grid and its delete dialog. */
export type MyPost = {
  id: string;
  type: string;
  title: string;
  /** The caption as stored, for Post options' header and Edit caption. */
  caption: string;
  cover_url: string;
  collab_brand: string | null;
  created_at: string;
  /** A video's or reel's length (migration 0025): the tile's badge. Only while MEDIA_SHAPE_ENABLED. */
  duration_ms?: number | null;
  /** How many photos a carousel has (the tile's badge); 0 or 1 for anything else. */
  slideCount: number;
  paid: PaidLabel;
  /** The booking, for a booked post (owner only): its delivery and review state. */
  booking: OwnerBooking | null;
};

/** A posts row as myPosts reads it (its column list is built at runtime). */
type MyPostRow = Omit<MyPost, "paid" | "booking" | "slideCount" | "caption"> & {
  caption: string | null;
  slides?: string[] | null;
};

export const myPosts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<MyPost[]> => {
    const { supabase, userId } = context;
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    // duration_ms is migration 0025's, named only while MEDIA_SHAPE_ENABLED.
    const { data, error } = await supabase
      .from("posts")
      .select<string, MyPostRow>(
        `id,type,title,caption,cover_url,collab_brand,created_at,slides${MEDIA_SHAPE_ENABLED ? ",duration_ms" : ""}`,
      )
      .eq("creator_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("myPosts failed", error);
      throw new UserFacingError("Failed to load posts", "unavailable");
    }
    // The slides are only counted (never signed): the grid shows covers.
    const rows = (data ?? []).map(({ slides, caption, duration_ms, ...p }) => ({
      ...p,
      caption: caption ?? "",
      ...(MEDIA_SHAPE_ENABLED ? { duration_ms: duration_ms ?? null } : {}),
      slideCount: Array.isArray(slides) ? slides.length : 0,
    }));
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ownerBookings } = await import("@/lib/booked-posts.server");
    const [signed, labels, bookings] = await Promise.all([
      signMany(rows.map((p) => p.cover_url)),
      paidLabels(rows.map((p) => ({ ...p, creator_id: userId }))),
      ownerBookings(
        supabaseAdmin as unknown as SupabaseClient,
        userId,
        rows.map((p) => p.id),
      ),
    ]);
    return rows.map((p) => ({
      ...p,
      cover_url: resolveMedia(p.cover_url, signed) ?? "",
      paid: labels.get(p.id) ?? null,
      booking: bookings.get(p.id) ?? null,
    }));
  });

/**
 * The delete dialog's booking for one of the creator's posts, checked with SokoSauti just now
 * (refreshOwnerBooking): a brand's review reaches this app only through the Collabs reconcile.
 */
export const myPostBooking = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ booking: OwnerBooking | null; fresh: boolean }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { refreshOwnerBooking } = await import("@/lib/booked-posts.server");
    const { listBookingsForUser } = await import("@/lib/collab.server");
    return await refreshOwnerBooking(
      supabaseAdmin as unknown as SupabaseClient,
      context.userId,
      data.post_id,
      listBookingsForUser,
    );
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
      .ilike("handle", escapeLike(data.handle))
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
        .select("id,handle,display_name,avatar_url,verified,is_premium")
        .or(`handle.ilike.${like},display_name.ilike.${like}`)
        .limit(20),
      supabaseAdmin
        .from("posts")
        .select<string, FeedPostRow>(feedPostColumns())
        .or(`title.ilike.${like},caption.ilike.${like},category.ilike.${like},industry.ilike.${like},collab_brand.ilike.${like}`)
        .order("created_at", { ascending: false })
        .limit(40),
    ]);

    const rows = postRows ?? [];
    const [signed, labels] = await Promise.all([
      signMany(rows.flatMap((p) => [p.cover_url, p.trailer_url, ...(p.slides ?? [])])),
      paidLabels(rows),
    ]);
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
      paid: labels.get(p.id) ?? null,
      location: p.location ?? null,
      ...mediaShapeOf(p),
      video_normalized: !!p.video_normalized,
      created_at: p.created_at,
      creator: badgeCreator(p.creator),
      likes: 0,
      comments: 0,
      subscribers: 0,
    }));
    const { suspendedIds } = await import("@/lib/reports.server");
    const suspended = await suspendedIds(
      supabaseAdmin,
      (creators ?? []).map((c) => c.id),
    );
    return {
      creators: (creators ?? []).filter((c) => !suspended.has(c.id)).map((c) => withBadge(c)),
      posts,
    };
  });

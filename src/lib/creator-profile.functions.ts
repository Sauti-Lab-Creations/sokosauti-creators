import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MEDIA_SHAPE_ENABLED } from "@/components/create/flags";
import type { PaidLabel } from "@/lib/paidLabel";

export type PublicCreator = {
  id: string;
  handle: string;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  cover_url: string | null;
  verified: boolean;
  is_premium: boolean;
  followers: number;
  following: number;
  subscribers: number;
  posts: number;
  likes: number;
  views: number;
  has_videos: boolean;
  posts_list: {
    id: string;
    type: string;
    title: string;
    cover_url: string;
    collab_brand: string | null;
    /** The tile's chip and the "Brand work" filter (src/lib/paidLabel.ts). */
    paid: PaidLabel;
    created_at: string;
    /** How many photos a carousel has (the tile's badge). */
    slideCount: number;
    /** A Reel's or Video's length (migration 0025, only while MEDIA_SHAPE_ENABLED). */
    duration_ms?: number | null;
  }[];
};

/** A posts row as getCreatorProfile reads it (its column list is built at runtime). */
type CreatorPostRow = {
  id: string;
  type: string;
  title: string;
  cover_url: string;
  collab_brand: string | null;
  created_at: string;
  views: number | null;
  slides: string[] | null;
  duration_ms?: number | null;
};

export type ProfilePreview = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  cover_url: string | null;
  verified: boolean;
  is_premium: boolean;
  bio: string;
  availability_status: "available" | "busy" | "unavailable";
};

export const getCreatorByHandle = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ handle: z.string().min(1).max(40) }).parse(d))
  .handler(async ({ data }): Promise<PublicCreator | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
    const handle = data.handle.replace(/^@/, "").toLowerCase();
    const { data: p } = await supabaseAdmin
      .from("profiles")
      .select("id,handle,display_name,bio,avatar_url,cover_url,verified,is_premium")
      .eq("handle", handle)
      .maybeSingle();
    if (!p) return null;
    // A suspended account (src/lib/reports.server.ts) has no public profile.
    const { suspendedIds } = await import("@/lib/reports.server");
    if ((await suspendedIds(supabaseAdmin, [p.id])).has(p.id)) return null;

    const [{ data: posts }, { count: followers }, { count: following }, { count: subscribers }] = await Promise.all([
      supabaseAdmin
        .from("posts")
        // duration_ms is migration 0025's: the Video tile's length, named only while
        // MEDIA_SHAPE_ENABLED.
        .select<string, CreatorPostRow>(
          `id,type,title,cover_url,collab_brand,created_at,views,slides${MEDIA_SHAPE_ENABLED ? ",duration_ms" : ""}`,
        )
        .eq("creator_id", p.id)
        .order("created_at", { ascending: false }),
      supabaseAdmin.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", p.id),
      supabaseAdmin.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", p.id),
      supabaseAdmin.from("subscriptions").select("creator_id", { count: "exact", head: true }).eq("creator_id", p.id),
    ]);

    const postIds = (posts ?? []).map((x: any) => x.id);
    const { data: likes } = await supabaseAdmin
      .from("likes")
      .select("post_id")
      .in("post_id", postIds.length ? postIds : ["00000000-0000-0000-0000-000000000000"]);

    const views = (posts ?? []).reduce((s: number, x: any) => s + (x.views ?? 0), 0);
    const has_videos = (posts ?? []).some((x: any) => x.type === "video" || x.type === "reel");
    const signed = await signMany((posts ?? []).map((x: any) => x.cover_url));
    const { labelsFor } = await import("@/lib/booked-posts.server");
    const labels = await labelsFor(
      supabaseAdmin as unknown as SupabaseClient,
      ((posts ?? []) as Array<{ id: string; collab_brand: string | null }>).map((x) => ({
        ...x,
        creator_id: p.id,
      })),
    );

    return {
      id: p.id,
      handle: p.handle,
      display_name: p.display_name,
      bio: p.bio ?? "",
      avatar_url: p.avatar_url,
      cover_url: (p as any).cover_url ?? null,
      verified: !!p.verified,
      is_premium: !!p.is_premium,
      followers: followers ?? 0,
      following: following ?? 0,
      subscribers: subscribers ?? 0,
      posts: (posts ?? []).length,
      likes: (likes ?? []).length,
      views,
      has_videos,
      posts_list: (posts ?? []).map((x: any) => ({
        id: x.id,
        type: x.type,
        title: x.title,
        cover_url: resolveMedia(x.cover_url, signed) ?? "",
        collab_brand: x.collab_brand,
        paid: labels.get(x.id) ?? null,
        created_at: x.created_at,
        slideCount: Array.isArray(x.slides) ? x.slides.length : 0,
        ...(MEDIA_SHAPE_ENABLED ? { duration_ms: x.duration_ms ?? null } : {}),
      })),
    };
  });

export const toggleFollow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ creator_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    if (userId === data.creator_id) throw new Error("You can't follow yourself");
    const { data: existing } = await supabase
      .from("follows")
      .select("follower_id")
      .eq("follower_id", userId)
      .eq("following_id", data.creator_id)
      .maybeSingle();
    if (existing) {
      await supabase.from("follows").delete().eq("follower_id", userId).eq("following_id", data.creator_id);
      return { following: false };
    }
    await supabase.from("follows").insert({ follower_id: userId, following_id: data.creator_id });
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin.from("notifications").insert({
        user_id: data.creator_id, actor_id: userId, type: "follow",
      });
    } catch (e) { console.error("follow notify failed", e); }
    return { following: true };
  });


export const myFollowState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ creator_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: row } = await supabase
      .from("follows")
      .select("follower_id")
      .eq("follower_id", userId)
      .eq("following_id", data.creator_id)
      .maybeSingle();
    return { following: !!row };
  });

// Lightweight preview shown to signed-in viewers who do not yet follow
// the creator. Returns identity + bio only — no metrics, no posts.
export const getCreatorPreview = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ handle: z.string().min(1).max(40) }).parse(d))
  .handler(async ({ data }): Promise<ProfilePreview | null> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const handle = data.handle.replace(/^@/, "").toLowerCase();
    const { data: p } = await supabaseAdmin
      .from("profiles")
      .select("id,handle,display_name,bio,avatar_url,cover_url,verified,is_premium,availability_status")
      .eq("handle", handle)
      .maybeSingle();
    if (!p) return null;
    const { suspendedIds } = await import("@/lib/reports.server");
    if ((await suspendedIds(supabaseAdmin, [p.id])).has(p.id)) return null;
    return {
      id: p.id,
      handle: p.handle,
      display_name: p.display_name,
      avatar_url: p.avatar_url,
      cover_url: (p as any).cover_url ?? null,
      verified: !!p.verified,
      is_premium: !!p.is_premium,
      bio: p.bio ?? "",
      availability_status: (p.availability_status ?? "available") as "available" | "busy" | "unavailable",
    };
  });

export type FollowerEntry = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  verified: boolean;
  is_premium: boolean;
};

// Returns the list of accounts that follow `creator_id`. Requires the
// caller to be signed in AND either be the owner or already follow the
// target creator (matches the profile-gating rule).
export const listFollowers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ creator_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<FollowerEntry[]> => {
    const { supabase, userId } = context;
    if (userId !== data.creator_id) {
      const { data: row } = await supabase
        .from("follows")
        .select("follower_id")
        .eq("follower_id", userId)
        .eq("following_id", data.creator_id)
        .maybeSingle();
      if (!row) throw new Error("Follow this creator to view their followers");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows } = await supabaseAdmin
      .from("follows")
      .select("follower:profiles!follows_follower_id_fkey(id,handle,display_name,avatar_url,verified,is_premium)")
      .eq("following_id", data.creator_id)
      .order("created_at", { ascending: false })
      .limit(200);
    return ((rows ?? []) as any[])
      .map((r) => r.follower)
      .filter(Boolean)
      .map((f: any) => ({
        id: f.id,
        handle: f.handle,
        display_name: f.display_name,
        avatar_url: f.avatar_url,
        verified: !!f.verified,
        is_premium: !!f.is_premium,
      }));
  });

export const requestVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data, error } = await supabase.rpc("request_verification", { _user_id: userId });
    if (error) throw error;
    return { status: data as string };
  });

export const foundingVerifiedCount = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.rpc("approved_verified_count");
  return { count: (data as number) ?? 0, slots: 100 };
});


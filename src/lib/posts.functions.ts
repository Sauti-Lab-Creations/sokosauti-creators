import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { moderateText } from "@/lib/moderation";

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
  collab_brand: string | null;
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

export const listPosts = createServerFn({ method: "GET" }).handler(async () => {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { signMany, resolveMedia } = await import("@/lib/sign-media.server");
  // Quality-first ranking. media_url (full content) is intentionally NOT returned —
  // clients call getPostMedia which performs a subscription/ownership entitlement check.
  const { data, error } = await supabaseAdmin
    .from("posts")
    .select(
      "id,type,title,caption,category,industry,is_hd,views,cover_url,trailer_url,collab_brand,created_at,creator:profiles!posts_creator_id_fkey(id,handle,display_name,avatar_url,verified)",
    )
    .order("is_hd", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(60);
  if (error) {
    console.error("listPosts failed", error);
    throw new Error("Failed to load feed");
  }

  const ids = (data ?? []).map((p: any) => p.id);
  const creatorIds = Array.from(new Set((data ?? []).map((p: any) => p.creator?.id).filter(Boolean)));

  const [{ data: likes }, { data: comments }, { data: subs }, signed] = await Promise.all([
    supabaseAdmin.from("likes").select("post_id").in("post_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
    supabaseAdmin.from("comments").select("post_id").in("post_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
    supabaseAdmin.from("subscriptions").select("creator_id").in("creator_id", creatorIds.length ? creatorIds : ["00000000-0000-0000-0000-000000000000"]),
    signMany((data ?? []).flatMap((p: any) => [p.cover_url, p.trailer_url])),
  ]);

  const count = <T extends { post_id?: string; creator_id?: string }>(rows: T[] | null, key: "post_id" | "creator_id") => {
    const m = new Map<string, number>();
    (rows ?? []).forEach((r) => {
      const k = (r as any)[key];
      m.set(k, (m.get(k) ?? 0) + 1);
    });
    return m;
  };
  const lm = count(likes as any, "post_id");
  const cm = count(comments as any, "post_id");
  const sm = count(subs as any, "creator_id");

  return (data ?? []).map((p: any): FeedPost => ({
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
    collab_brand: p.collab_brand,
    created_at: p.created_at,
    creator: p.creator ?? { id: "", handle: "creator", display_name: "Creator", avatar_url: null, verified: false },
    likes: lm.get(p.id) ?? 0,
    comments: cm.get(p.id) ?? 0,
    subscribers: sm.get(p.creator?.id) ?? 0,
  }));
});

// Entitlement-gated fetch for full post media. Viewer must be the creator
// or have an active subscription to that creator.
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

const CreateSchema = z.object({
  type: z.enum(["Photo", "Video", "Reel", "Write"]),
  title: z.string().min(1).max(140),
  caption: z.string().max(2000).optional().default(""),
  category: z.string().max(40).optional().nullable(),
  industry: z.string().max(40).optional().nullable(),
  is_hd: z.boolean().optional().default(false),
  cover_url: z.string().min(1).max(500),
  media_url: z.string().min(1).max(500).nullable().optional(),
  trailer_url: z.string().min(1).max(500).nullable().optional(),
  collab_brand: z.string().max(80).optional().nullable(),
});

export const createPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => CreateSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const mod = moderateText(data.title, data.caption, data.collab_brand, data.category, data.industry);
    if (!mod.ok) throw new Error(mod.reason);
    const { data: row, error } = await supabase
      .from("posts")
      .insert({ ...data, creator_id: userId })
      .select("id")
      .single();
    if (error) throw error;
    return { id: row.id };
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
    return { subscribed: true };
  });

export const addComment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ post_id: z.string().uuid(), body: z.string().min(1).max(1000) }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const mod = moderateText(data.body);
    if (!mod.ok) throw new Error(mod.reason);
    const { error } = await supabase.from("comments").insert({ post_id: data.post_id, user_id: userId, body: data.body });
    if (error) throw error;
    return { ok: true };
  });

export const myProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
    if (error) throw error;
    const [{ count: postCount }, { count: subCount }, { count: followerCount }] = await Promise.all([
      supabase.from("posts").select("id", { count: "exact", head: true }).eq("creator_id", userId),
      supabase.from("subscriptions").select("creator_id", { count: "exact", head: true }).eq("creator_id", userId),
      supabase.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", userId),
    ]);
    return { profile: data, postCount: postCount ?? 0, subscriberCount: subCount ?? 0, followerCount: followerCount ?? 0 };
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
    const [{ data: likes }, { data: subs }] = await Promise.all([
      supabase.from("likes").select("post_id").eq("user_id", userId),
      supabase.from("subscriptions").select("creator_id").eq("subscriber_id", userId),
    ]);
    return {
      likedPostIds: (likes ?? []).map((r: any) => r.post_id as string),
      subscribedCreatorIds: (subs ?? []).map((r: any) => r.creator_id as string),
    };
  });


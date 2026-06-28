import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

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
    created_at: string;
  }[];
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

    const [{ data: posts }, { count: followers }, { count: following }, { count: subscribers }] = await Promise.all([
      supabaseAdmin
        .from("posts")
        .select("id,type,title,cover_url,collab_brand,created_at,views")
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
        created_at: x.created_at,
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

export const setPremium = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ premium: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    // Premium can only be self-cancelled. Granting premium requires a verified
    // payment/entitlement and must be performed by trusted server code after
    // a payment provider webhook confirms a paid subscription — never from a
    // client-controlled boolean (that was a privilege-escalation vector).
    if (data.premium === true) {
      throw new Error("Premium upgrades require an active paid subscription. Payment is not yet available — please join the waitlist.");
    }
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("profiles").update({ is_premium: false }).eq("id", userId);
    if (error) throw error;
    return { ok: true, premium: false };
  });

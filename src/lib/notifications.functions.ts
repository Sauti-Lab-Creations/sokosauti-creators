import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type NotificationItem = {
  id: string;
  type: "like" | "comment" | "follow" | "subscribe" | "mention";
  post_id: string | null;
  body: string | null;
  read: boolean;
  created_at: string;
  actor: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
  post_cover: string | null;
};

export const listNotifications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<NotificationItem[]> => {
    const { supabase, userId } = context;
    const { data, error } = await supabase
      .from("notifications")
      .select(
        "id,type,post_id,body,read,created_at,actor:profiles!notifications_actor_id_fkey(id,handle,display_name,avatar_url),post:posts!notifications_post_id_fkey(cover_url)",
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(80);
    if (error) throw error;
    return (data ?? []).map((r: any) => ({
      id: r.id,
      type: r.type,
      post_id: r.post_id,
      body: r.body,
      read: r.read,
      created_at: r.created_at,
      actor: r.actor,
      post_cover: r.post?.cover_url ?? null,
    }));
  });

export const markAllRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    await supabase.from("notifications").update({ read: true }).eq("user_id", userId).eq("read", false);
    return { ok: true };
  });

export const unreadCount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { count } = await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("read", false);
    return { count: count ?? 0 };
  });

export const updateNotifPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({
      notif_likes: z.boolean().optional(),
      notif_comments: z.boolean().optional(),
      notif_follows: z.boolean().optional(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { error } = await supabase.from("profiles").update(data).eq("id", userId);
    if (error) throw error;
    return { ok: true };
  });

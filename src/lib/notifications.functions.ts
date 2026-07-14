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
      .select("id,type,post_id,body,read,created_at,actor_id")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(80);
    if (error) throw error;
    const rows = (data ?? []) as Array<{
      id: string; type: any; post_id: string | null; body: string | null;
      read: boolean; created_at: string; actor_id: string | null;
    }>;

    const actorIds = Array.from(new Set(rows.map((r) => r.actor_id).filter((v): v is string => !!v)));
    const postIds = Array.from(new Set(rows.map((r) => r.post_id).filter((v): v is string => !!v)));

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [actorsRes, postsRes] = await Promise.all([
      actorIds.length
        ? supabaseAdmin.from("profiles").select("id,handle,display_name,avatar_url").in("id", actorIds)
        : Promise.resolve({ data: [] as any[] }),
      postIds.length
        ? supabaseAdmin.from("posts").select("id,cover_url").in("id", postIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    const actorMap = new Map<string, any>();
    (actorsRes.data ?? []).forEach((a: any) => actorMap.set(a.id, a));
    const postMap = new Map<string, string | null>();
    (postsRes.data ?? []).forEach((p: any) => postMap.set(p.id, p.cover_url ?? null));

    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      post_id: r.post_id,
      body: r.body,
      read: r.read,
      created_at: r.created_at,
      actor: r.actor_id ? actorMap.get(r.actor_id) ?? null : null,
      post_cover: r.post_id ? postMap.get(r.post_id) ?? null : null,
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

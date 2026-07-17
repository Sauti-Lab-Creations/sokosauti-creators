import { useEffect, useState, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { listNotifications, unreadCount } from "@/lib/notifications.functions";
import { getPostMetrics } from "@/lib/postViews.functions";

export function useUnreadNotifications() {
  const { user } = useSession();
  const fn = useServerFn(unreadCount);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["notif-unread", user?.id],
    queryFn: () => fn(),
    enabled: !!user,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`notif:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        () => {
          qc.invalidateQueries({ queryKey: ["notif-unread", user.id] });
          qc.invalidateQueries({ queryKey: ["notifications", user.id] });
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [user, qc]);

  return q.data?.count ?? 0;
}

export function useNotifications() {
  const { user } = useSession();
  const fn = useServerFn(listNotifications);
  return useQuery({
    queryKey: ["notifications", user?.id],
    queryFn: () => fn(),
    enabled: !!user,
  });
}

// Realtime per-post metrics (likes/comments/views)
export function usePostMetrics(postId: string, initial: { likes: number; comments: number; views: number }) {
  const [m, setM] = useState(initial);
  const metricsFn = useServerFn(getPostMetrics);
  const refresh = useCallback(async () => {
    try {
      const next = await metricsFn({ data: { postId } });
      setM(next);
    } catch {
      setM((current) => current);
    }
  }, [metricsFn, postId]);

  useEffect(() => {
    // Hydrate from DB on mount so counts reflect any activity since the feed
    // was fetched (e.g. comments added while the panel was open and the rail
    // was unmounted).
    void refresh();
    const onLocalRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ postId?: string }>).detail;
      if (detail?.postId === postId) void refresh();
    };
    window.addEventListener("sokosauti:post-metrics-refresh", onLocalRefresh);
    const poll = window.setInterval(() => void refresh(), 15_000);
    const ch = supabase
      .channel(`post-metrics:${postId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "likes", filter: `post_id=eq.${postId}` }, () => void refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "comments", filter: `post_id=eq.${postId}` }, () => void refresh())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "posts", filter: `id=eq.${postId}` }, () => void refresh())
      .subscribe();
    return () => {
      window.clearInterval(poll);
      window.removeEventListener("sokosauti:post-metrics-refresh", onLocalRefresh);
      supabase.removeChannel(ch);
    };
  }, [postId, refresh]);

  return m;
}

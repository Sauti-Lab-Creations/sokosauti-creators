import { useEffect, useState, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { listNotifications, unreadCount } from "@/lib/notifications.functions";
import { getPostMetrics } from "@/lib/postViews.functions";

type MetricsUpdateDetail = { postId?: string; views?: number; likes?: number; comments?: number };

let metricsBroadcastChannel: ReturnType<typeof supabase.channel> | null = null;
let metricsBroadcastReady: Promise<void> | null = null;

function emitLocalMetricsRefresh(detail: MetricsUpdateDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("sokosauti:post-metrics-refresh", { detail }));
}

function ensurePostMetricsBroadcastChannel() {
  if (typeof window === "undefined") return Promise.resolve();
  if (metricsBroadcastReady) return metricsBroadcastReady;

  const channel = supabase
    .channel("sokosauti-post-metrics")
    .on("broadcast", { event: "post-metrics-refresh" }, ({ payload }) => {
      emitLocalMetricsRefresh(payload as MetricsUpdateDetail);
    });

  metricsBroadcastChannel = channel;
  metricsBroadcastReady = new Promise((resolve) => {
    const timeout = window.setTimeout(resolve, 1_500);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        window.clearTimeout(timeout);
        resolve();
      }
    });
  });

  return metricsBroadcastReady;
}

export async function publishPostMetricsRefresh(detail: MetricsUpdateDetail) {
  emitLocalMetricsRefresh(detail);
  try {
    await ensurePostMetricsBroadcastChannel();
    await metricsBroadcastChannel?.send({ type: "broadcast", event: "post-metrics-refresh", payload: detail });
  } catch {
    // Local UI was already updated; database polling/realtime is the fallback.
  }
}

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
export function usePostMetrics(
  postId: string,
  initial: { likes: number; comments: number; views: number },
  enabled = true,
) {
  const [m, setM] = useState(initial);
  const metricsFn = useServerFn(getPostMetrics);

  const applyRealtimeUpdate = useCallback((detail?: MetricsUpdateDetail) => {
    if (detail?.postId !== postId) return false;
    let applied = false;
    setM((current) => {
      const next = {
        likes: typeof detail.likes === "number" ? detail.likes : current.likes,
        comments: typeof detail.comments === "number" ? detail.comments : current.comments,
        views: typeof detail.views === "number" ? Math.max(current.views, detail.views) : current.views,
      };
      applied = next.likes !== current.likes || next.comments !== current.comments || next.views !== current.views;
      return applied ? next : current;
    });
    return applied;
  }, [postId]);

  const refresh = useCallback(async () => {
    try {
      const next = await metricsFn({ data: { postId } });
      setM(next);
    } catch {
      setM((current) => current);
    }
  }, [metricsFn, postId]);

  useEffect(() => {
    // Only the visible/active post subscribes and polls. Off-screen feed items
    // keep their last known counts instead of opening a channel each.
    if (!enabled) return;
    // Hydrate from DB on mount so counts reflect any activity since the feed
    // was fetched (e.g. comments added while the panel was open and the rail
    // was unmounted).
    void refresh();
    void ensurePostMetricsBroadcastChannel();
    const onLocalRefresh = (event: Event) => {
      const detail = (event as CustomEvent<MetricsUpdateDetail>).detail;
      if (detail?.postId === postId && !applyRealtimeUpdate(detail)) void refresh();
    };
    window.addEventListener("sokosauti:post-metrics-refresh", onLocalRefresh);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 10_000);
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
  }, [applyRealtimeUpdate, enabled, postId, refresh]);

  return m;
}

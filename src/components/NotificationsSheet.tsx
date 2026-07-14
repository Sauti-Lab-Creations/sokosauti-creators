import { Heart, MessageCircle, UserPlus, Sparkles, AtSign, X } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatDistanceToNow } from "date-fns";
import { useNotifications } from "@/hooks/use-notifications";
import { markAllRead } from "@/lib/notifications.functions";
import { useSession } from "@/hooks/use-session";

const ICON: Record<string, typeof Heart> = {
  like: Heart,
  comment: MessageCircle,
  follow: UserPlus,
  subscribe: Sparkles,
  mention: AtSign,
};
const VERB: Record<string, string> = {
  like: "liked this",
  comment: "commented on your post:",
  follow: "followed you",
  subscribe: "subscribed to your channel",
  mention: "mentioned you in a post:",
};

export function NotificationsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const q = useNotifications();
  const markFn = useServerFn(markAllRead);
  const markMut = useMutation({
    mutationFn: () => markFn(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["notif-unread", user?.id] });
      qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
    },
  });
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-end bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[85dvh] w-full max-w-[480px] overflow-y-auto rounded-t-3xl bg-popover p-4 pb-10 shadow-glow"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Notifications</h2>
          <div className="flex items-center gap-1">
            <button
              onClick={() => markMut.mutate()}
              className="rounded-full bg-surface-elevated px-3 py-1 text-xs font-semibold text-muted-foreground"
            >
              Mark all read
            </button>
            <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-full bg-surface-elevated">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {!user && <p className="py-10 text-center text-sm text-muted-foreground">Sign in to see notifications.</p>}
        {user && q.isLoading && <p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>}
        {user && q.data && q.data.length === 0 && (
          <div className="py-10 text-center">
            <p className="text-sm font-semibold">No notifications yet</p>
            <p className="mt-1 text-xs text-muted-foreground">Likes, comments and follows will appear here.</p>
          </div>
        )}

        <ul className="space-y-1.5">
          {(q.data ?? []).map((n) => {
            const Icon = ICON[n.type] ?? Heart;
            return (
              <li
                key={n.id}
                className={`flex items-center gap-3 rounded-2xl p-2.5 ${n.read ? "" : "bg-primary/10"}`}
              >
                <div className="relative">
                  {n.actor?.avatar_url ? (
                    <img src={n.actor.avatar_url} alt="" className="h-10 w-10 rounded-full object-cover" />
                  ) : (
                    <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-elevated text-sm font-bold">
                      {(n.actor?.display_name ?? "?").charAt(0)}
                    </span>
                  )}
                  <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-popover">
                    <Icon className="h-3 w-3" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="font-semibold">{n.actor?.display_name ?? "Someone"}</span>{" "}
                    <span className="text-muted-foreground">{VERB[n.type]}</span>
                    {n.body && <span className="text-foreground"> {n.body}</span>}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                  </p>
                </div>
                {n.post_cover && (
                  <img src={n.post_cover} alt="" className="h-10 w-10 rounded-lg object-cover" />
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { Heart, X, Send } from "lucide-react";
import { toast } from "sonner";
import { listComments, addComment, toggleCommentLike, type FeedComment } from "@/lib/posts.functions";
import { MAX_COMMENT_LENGTH } from "@/lib/posts.shared";
import { userFacingMessage } from "@/lib/userFacingError";
import { formatCount } from "@/lib/creator-data";
import { useSession } from "@/hooks/use-session";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { ReportSheet, type ReportSubject } from "@/components/report/ReportSheet";

/**
 * Threaded comments for a post, with optimistic posting and likes. Rendered
 * inside a flex column: full-screen video slides and the home feed's bottom
 * sheet both wrap it.
 */
export function CommentsPanel({ postId, onClose }: { postId: string; onClose: () => void }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listFn = useServerFn(listComments);
  const addFn = useServerFn(addComment);
  const likeFn = useServerFn(toggleCommentLike);
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const [expandedThreads, setExpandedThreads] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const [reporting, setReporting] = useState<ReportSubject | null>(null);


  const requireAuth = (cb: () => void) => {
    if (!user) { toast("Sign in to continue"); navigate({ to: "/auth" }); return; }
    cb();
  };

  const q = useQuery<FeedComment[]>({
    queryKey: ["comments", postId, user?.id ?? null],
    queryFn: () => listFn({ data: { post_id: postId, viewer_id: user?.id ?? null } }),
  });

  const addMut = useMutation({
    mutationFn: (v: { body: string; parent_id: string | null }) =>
      addFn({ data: { post_id: postId, body: v.body, parent_id: v.parent_id } }),
    onMutate: async (v) => {
      const key = ["comments", postId, user?.id ?? null];
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<FeedComment[]>(key);
      const optimistic: FeedComment = {
        id: `temp-${Date.now()}`,
        body: v.body,
        created_at: new Date().toISOString(),
        parent_id: v.parent_id,
        like_count: 0,
        liked_by_me: false,
        user: {
          id: user?.id ?? "me",
          handle: user?.user_metadata?.handle ?? "you",
          display_name: user?.user_metadata?.display_name ?? "You",
          avatar_url: user?.user_metadata?.avatar_url ?? null,
          verified: false,
        },
      };
      qc.setQueryData(key, [optimistic, ...(prev ?? [])]);
      setText("");
      setReplyTo(null);
      return { prev, key };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev);
      toast.error(userFacingMessage(e, "Could not post your comment. Try again."));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["comments", postId] }),
  });

  const likeMut = useMutation({
    mutationFn: (commentId: string) => likeFn({ data: { comment_id: commentId } }),
    onMutate: async (commentId: string) => {
      const key = ["comments", postId, user?.id ?? null];
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<FeedComment[]>(key);
      qc.setQueryData<FeedComment[]>(key, (old) =>
        (old ?? []).map((c) =>
          c.id === commentId
            ? { ...c, liked_by_me: !c.liked_by_me, like_count: c.like_count + (c.liked_by_me ? -1 : 1) }
            : c,
        ),
      );
      return { prev, key };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev && ctx.key) qc.setQueryData(ctx.key, ctx.prev); },
  });

  const all = q.data ?? [];
  const topLevel = all.filter((c) => !c.parent_id);
  const repliesByParent = new Map<string, FeedComment[]>();
  all.filter((c) => c.parent_id).forEach((c) => {
    const arr = repliesByParent.get(c.parent_id!) ?? [];
    arr.push(c);
    repliesByParent.set(c.parent_id!, arr);
  });
  // reply threads oldest → newest for readability
  repliesByParent.forEach((arr) => arr.sort((a, b) => a.created_at.localeCompare(b.created_at)));

  const onReply = (c: FeedComment) => {
    requireAuth(() => {
      setReplyTo({ id: c.id, name: c.user.display_name });
      setTimeout(() => inputRef.current?.focus(), 0);
    });
  };

  const renderComment = (c: FeedComment, isReply: boolean) => (
    <li key={c.id} className={`flex gap-3 py-3 ${isReply ? "pl-8" : ""}`}>
      {c.user.avatar_url ? (
        <img src={c.user.avatar_url} alt="" className={`${isReply ? "h-7 w-7" : "h-8 w-8"} rounded-full object-cover`} />
      ) : (
        <span className={`grid ${isReply ? "h-7 w-7" : "h-8 w-8"} place-items-center rounded-full bg-surface text-xs font-bold`}>
          {c.user.display_name.charAt(0)}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 text-xs font-semibold">
          <span className="truncate">{c.user.display_name}</span>
          {c.user.verified && <VerifiedBadge className="h-3.5 w-3.5" />}
        </p>
        <p className="text-sm">{c.body}</p>
        <div className="mt-1 flex items-center gap-4">
          <button
            type="button"
            onClick={() => onReply(c)}
            className="text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            Reply
          </button>
          {c.user.id !== user?.id && !c.id.startsWith("temp-") && (
            <button
              type="button"
              onClick={() =>
                setReporting({
                  type: "comment",
                  id: c.id,
                  name: `Comment by ${c.user.display_name}`,
                })
              }
              className="text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              Report
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => requireAuth(() => likeMut.mutate(c.id))}
        className="flex flex-col items-center gap-0.5 pl-2 pt-1"
        aria-label={c.liked_by_me ? "Unlike comment" : "Like comment"}
      >
        <Heart className={`h-4 w-4 ${c.liked_by_me ? "fill-primary text-primary" : "text-muted-foreground"}`} />
        {c.like_count > 0 && (
          <span className="text-[10px] tabular-nums text-muted-foreground">{formatCount(c.like_count)}</span>
        )}
      </button>
    </li>
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col rounded-t-3xl bg-background text-foreground shadow-2xl">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <p className="font-display text-sm font-bold">Comments</p>
        <button onClick={onClose} aria-label="Close comments" className="grid h-8 w-8 place-items-center rounded-full bg-surface">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        {q.isLoading && <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>}
        <ul className="divide-y divide-border">
          {topLevel.map((c) => {
            const replies = repliesByParent.get(c.id) ?? [];
            const expanded = expandedThreads.has(c.id);
            const shown = replies.length <= 1 || expanded ? replies : replies.slice(0, 1);
            const hiddenCount = replies.length - shown.length;
            return (
              <div key={c.id}>
                {renderComment(c, false)}
                {shown.map((r) => renderComment(r, true))}
                {replies.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedThreads((prev) => {
                        const next = new Set(prev);
                        if (next.has(c.id)) next.delete(c.id);
                        else next.add(c.id);
                        return next;
                      })
                    }
                    className="ml-8 mb-3 flex items-center gap-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
                  >
                    <span className="h-px w-6 bg-border" />
                    {expanded ? "Hide replies" : `View ${hiddenCount} ${hiddenCount === 1 ? "reply" : "replies"}`}
                  </button>
                )}
              </div>
            );
          })}
          {!q.isLoading && all.length === 0 && (
            <li className="py-6 text-center text-xs text-muted-foreground">Be the first to comment.</li>
          )}
        </ul>
      </div>

      {replyTo && (
        <div className="flex items-center justify-between border-t border-border bg-surface px-4 py-1.5 text-xs">
          <span className="text-muted-foreground">Replying to <span className="font-semibold text-foreground">{replyTo.name}</span></span>
          <button type="button" onClick={() => setReplyTo(null)} className="font-semibold text-muted-foreground">Cancel</button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          requireAuth(() => {
            const body = text.trim();
            if (!body) return;
            addMut.mutate({ body, parent_id: replyTo?.id ?? null });
          });
        }}
        className="flex items-center gap-2 border-t border-border px-3 py-3"
      >
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          placeholder={replyTo ? `Reply to ${replyTo.name}…` : "Add a comment…"}
          className="flex-1 rounded-full bg-surface px-4 py-2.5 text-sm focus:outline-none"
        />
        <button
          type="submit"
          disabled={addMut.isPending || !text.trim()}
          className="grid h-10 w-10 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
          aria-label="Send"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
      {reporting && <ReportSheet subjects={[reporting]} onClose={() => setReporting(null)} />}
    </div>
  );
}

import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { Heart, MessageCircle, Share2, Volume2, VolumeX, Sparkles, ChevronLeft, Eye, X, Send } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { toast } from "sonner";
import { listPosts, toggleLike, toggleSubscribe, listComments, addComment, type FeedPost } from "@/lib/posts.functions";
import { toggleFollow } from "@/lib/creator-profile.functions";
import { supabase } from "@/integrations/supabase/client";
import { formatCount } from "@/lib/creator-data";
import { useSession } from "@/hooks/use-session";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { usePostMetrics } from "@/hooks/use-notifications";
import { AdaptiveVideo } from "@/components/AdaptiveVideo";

const watchQuery = queryOptions({ queryKey: ["posts", "watch"], queryFn: () => listPosts({ data: { scope: "watch" } }) });

export const Route = createFileRoute("/videos")({
  head: () => ({
    meta: [
      { title: "Videos & Reels · SokoSauti Creators Hub" },
      { name: "description", content: "Watch reels and long-form videos from African creators on SokoSauti." },
      { property: "og:title", content: "Videos & Reels · SokoSauti Creators Hub" },
      { property: "og:description", content: "Watch reels and long-form videos from African creators on SokoSauti." },
      { property: "og:url", content: "https://creators.sokosauti.com/videos" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/videos" }],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(watchQuery),
  component: VideosPage,
  errorComponent: () => <div className="p-6 text-sm text-muted-foreground">Couldn&#39;t load. Please try again.</div>,
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

type Tab = "explore" | "foryou" | "following";

function isPlayableVideoUrl(value: string | null | undefined) {
  return !!value && /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i.test(value);
}

function VideosPage() {
  const { data: posts } = useSuspenseQuery(watchQuery);
  const [tab, setTab] = useState<Tab>("foryou");
  const { followingIds, subscribedCreatorIds } = useMyInteractions();
  const navigate = useNavigate();
  const [muted, setMuted] = useState(true);

  const list = useMemo(() => {
    const playable = posts.filter((p) => isPlayableVideoUrl(p.trailer_url));
    if (tab === "following") return playable.filter((p) => followingIds.has(p.creator.id) || subscribedCreatorIds.has(p.creator.id));
    if (tab === "explore") return [...playable].reverse();
    return playable;
  }, [posts, tab, followingIds, subscribedCreatorIds]);

  return (
    <div className="fixed inset-0 z-40 bg-black text-white">
      <h1 className="sr-only">Creator Videos and Reels</h1>
      {/* Top overlay: back + tabs */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent px-4 pt-6 pb-10">
        <button
          onClick={() => navigate({ to: "/" })}
          aria-label="Back"
          className="pointer-events-auto grid h-10 w-10 place-items-center rounded-full bg-white/10 backdrop-blur-md"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="pointer-events-auto flex items-center gap-4 text-sm font-semibold">
          {(["explore", "foryou", "following"] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`relative pb-1 ${tab === t ? "text-white" : "text-white/60"}`}
            >
              {t === "foryou" ? "For You" : t === "following" ? "Following" : "Explore"}
              {tab === t && <span className="absolute -bottom-0 left-1/2 h-0.5 w-6 -translate-x-1/2 rounded-full bg-white" />}
            </button>
          ))}
        </div>
        <button
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? "Unmute" : "Mute"}
          className="pointer-events-auto grid h-10 w-10 place-items-center rounded-full bg-white/10 backdrop-blur-md"
        >
          {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
        </button>
      </div>

      {/* Snap-scroll feed */}
      <div className="h-[100dvh] w-full snap-y snap-mandatory overflow-y-auto overscroll-none">
        {list.length === 0 ? (
          <div className="grid h-full w-full place-items-center text-center text-sm text-white/70">
            <div>
              <p className="font-semibold">No videos here yet</p>
              <p className="mt-1 text-xs">{tab === "following" ? "Follow creators to see their work." : "Check back soon."}</p>
            </div>
          </div>
        ) : (
          list.map((p, i) => (
            <VideoSlide
              key={p.id}
              post={p}
              muted={muted}
              priority={i === 0}
              nextSrc={list[i + 1]?.trailer_url ?? undefined}
            />
          ))

        )}
      </div>
    </div>
  );
}

// Coordinator: only one <video> plays at a time across the feed.
function pauseAllExcept(active: HTMLVideoElement) {
  document.querySelectorAll<HTMLVideoElement>("video[data-feed='1']").forEach((v) => {
    if (v !== active && !v.paused) {
      v.pause();
    }
  });
}

function VideoSlide({ post, muted, priority, nextSrc }: { post: FeedPost; muted: boolean; priority: boolean; nextSrc?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const vref = useRef<HTMLVideoElement>(null);
  const viewed = useRef(false);
  const [active, setActive] = useState(priority);
  const [commentsOpen, setCommentsOpen] = useState(false);
  // Only warm the next slide once THIS slide has enough buffered to play
  // through — otherwise the next-slide preload steals bandwidth mid-playback
  // and the current video stalls on weak connections.
  const [canWarmNext, setCanWarmNext] = useState(false);
  const src = post.trailer_url ?? undefined;
  const poster = post.cover_url || undefined;
  const posterIsVideo = !!poster && /\.(mp4|m4v|mov|webm)(\?|$)/i.test(poster);
  const shouldMountVideo = !!src && active;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        const v = vref.current;
        const isActive = e.isIntersecting && e.intersectionRatio > 0.6;
        setActive(isActive);
        if (isActive) {
          if (!viewed.current) {
            viewed.current = true;
            supabase.rpc("increment_post_views", { _post_id: post.id }).then(() => {});
          }
        } else if (v) {
          v.pause();
          setCanWarmNext(false);
        }
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [post.id]);

  useEffect(() => { if (vref.current) vref.current.muted = muted; }, [muted]);

  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    if (active) {
      pauseAllExcept(v);
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [active, src]);

  // Close comments when slide scrolls away
  useEffect(() => { if (!active) setCommentsOpen(false); }, [active]);

  // Gate next-slide warming on the current player actually being ahead of
  // playback. readyState >= 3 means we have enough for at least one frame
  // beyond the current position, so prefetching next won't cause stalls.
  useEffect(() => {
    const v = vref.current;
    if (!v || !active) return;
    const check = () => { if (v.readyState >= 3) setCanWarmNext(true); };
    check();
    v.addEventListener("canplaythrough", check);
    v.addEventListener("playing", check);
    return () => {
      v.removeEventListener("canplaythrough", check);
      v.removeEventListener("playing", check);
    };
  }, [active, post.id]);

  return (
    <section ref={ref} className="relative flex h-[100dvh] w-full snap-start snap-always flex-col overflow-hidden bg-black">
      {/* Video stage — shrinks to top 45dvh when comments open (Instagram Reels style) */}
      <div
        className={`relative w-full overflow-hidden bg-black transition-[height] duration-300 ${
          commentsOpen ? "h-[45dvh]" : "h-[100dvh]"
        }`}
      >
        {shouldMountVideo ? (
          <AdaptiveVideo
            ref={vref}
            src={src}
            poster={!posterIsVideo ? poster : undefined}
            data-feed="1"
            autoPlay={active}
            loop
            playsInline
            muted={muted}
            preload={active ? "auto" : "metadata"}
            disablePictureInPicture
            disableRemotePlayback
            controlsList="nodownload noremoteplayback noplaybackrate"
            className="absolute inset-0 h-full w-full bg-black object-contain"
            onPlay={(e) => pauseAllExcept(e.currentTarget)}
            onContextMenu={(e) => e.preventDefault()}
          />
        ) : poster && !posterIsVideo ? (
          <img src={poster} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full bg-black object-contain" />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-xs text-white/60">Loading video…</div>
        )}

        {active && canWarmNext && nextSrc && /\.m3u8(\?|$)/i.test(nextSrc) && (
          <link rel="prefetch" as="fetch" href={nextSrc} crossOrigin="anonymous" />
        )}

        {!commentsOpen && (
          <>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black via-black/70 to-transparent" />
            <SlideRail post={post} onOpenComments={() => setCommentsOpen(true)} />
            <div className="absolute inset-x-0 bottom-2 z-20 pl-2 pr-16 text-white">
              <p className="text-sm font-semibold [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
                @{post.creator.handle}
                {post.creator.verified && <VerifiedBadge className="ml-1 inline-block h-3.5 w-3.5 align-[-2px]" />}
              </p>
              <h2 className="mt-0.5 font-display text-base font-bold leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">{post.title}</h2>
              {post.caption && (
                <p className="mt-0.5 line-clamp-2 text-xs text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">{post.caption}</p>
              )}
              {post.collab_brand && (
                <span className="mt-1 inline-flex rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold uppercase backdrop-blur-md">
                  Paid · {post.collab_brand}
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {commentsOpen && (
        <CommentsPanel postId={post.id} onClose={() => setCommentsOpen(false)} />
      )}
    </section>
  );
}


function SlideRail({ post }: { post: FeedPost }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { likedPostIds, followingIds, subscribedCreatorIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const qc = useQueryClient();
  const metrics = usePostMetrics(post.id, { likes: post.likes, comments: post.comments, views: post.views });
  const [commentsOpen, setCommentsOpen] = useState(false);

  const likeFn = useServerFn(toggleLike);
  const followFn = useServerFn(toggleFollow);
  const subFn = useServerFn(toggleSubscribe);

  const liked = likedPostIds.has(post.id);
  const following = followingIds.has(post.creator.id);
  const subscribed = subscribedCreatorIds.has(post.creator.id);

  const requireAuth = (cb: () => void) => {
    if (!user) { toast("Sign in to continue"); navigate({ to: "/auth" }); return; }
    cb();
  };

  const likeMut = useMutation({
    mutationFn: () => likeFn({ data: { post_id: post.id } }),
    onSettled: () => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["posts", "watch"] });
      qc.invalidateQueries({ queryKey: ["posts", "home"] });
    },
  });

  const followMut = useMutation({
    mutationFn: () => followFn({ data: { creator_id: post.creator.id } }),
    onSettled: () => invalidate(),
  });
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onSettled: () => invalidate(),
  });

  const onShare = async () => {
    const url = window.location.origin + "/?p=" + post.id;
    try {
      if (navigator.share) await navigator.share({ title: post.title, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch {}
  };

  return (
    <div className="absolute bottom-28 left-1 z-20 flex flex-col items-start gap-3 pl-1">
      {/* Avatar + follow */}
      <div className="relative">
        <button
          onClick={() => navigate({ to: "/c/$handle", params: { handle: post.creator.handle } })}
          className="block"
        >
          {post.creator.avatar_url ? (
            <img src={post.creator.avatar_url} alt={post.creator.display_name} className="h-10 w-10 rounded-full object-cover ring-2 ring-white" />
          ) : (
            <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-elevated text-xs font-bold ring-2 ring-white">
              {post.creator.display_name.charAt(0)}
            </span>
          )}
        </button>
        {!following && (
          <button
            onClick={() => requireAuth(() => followMut.mutate())}
            aria-label="Follow"
            className="absolute -bottom-1.5 left-1/2 grid h-4 w-4 -translate-x-1/2 place-items-center rounded-full bg-primary text-[10px] leading-none text-primary-foreground ring-2 ring-black"
          >
            +
          </button>
        )}
      </div>

      <RailButton
        icon={<Heart className={`h-6 w-6 ${liked ? "fill-primary text-primary" : ""}`} />}
        label={formatCount(metrics.likes)}
        onClick={() => requireAuth(() => likeMut.mutate())}
      />
      <RailButton
        icon={<MessageCircle className="h-6 w-6" />}
        label={formatCount(metrics.comments)}
        onClick={() => setCommentsOpen(true)}
      />
      {commentsOpen && (
        <CommentsSheet post={post} onClose={() => setCommentsOpen(false)} requireAuth={requireAuth} />
      )}
      <RailButton
        icon={<Eye className="h-6 w-6" />}
        label={formatCount(metrics.views)}
        onClick={() => {}}
      />
      <RailButton icon={<Share2 className="h-6 w-6" />} label="Share" onClick={onShare} />

      {post.type === "Video" && (
        <button
          onClick={() => requireAuth(() => subMut.mutate())}
          className={`mt-0.5 rounded-full px-2.5 py-1 text-[10px] font-bold ${
            subscribed ? "bg-white/20 text-white" : "bg-primary text-primary-foreground"
          }`}
        >
          <span className="flex items-center gap-1"><Sparkles className="h-3 w-3" />{subscribed ? "Subscribed" : "Subscribe"}</span>
        </button>
      )}
    </div>
  );
}

function RailButton({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-0.5 text-white">
      <span className="grid h-9 w-9 place-items-center">{icon}</span>
      <span className="text-[10px] font-semibold leading-none tabular-nums">{label}</span>
    </button>
  );
}

function CommentsSheet({ post, onClose, requireAuth }: { post: FeedPost; onClose: () => void; requireAuth: (cb: () => void) => void }) {
  const postId = post.id;
  const { user } = useSession();
  const qc = useQueryClient();
  const listFn = useServerFn(listComments);
  const addFn = useServerFn(addComment);
  const [text, setText] = useState("");
  const [showFullCaption, setShowFullCaption] = useState(false);

  const q = useQuery({
    queryKey: ["comments", postId],
    queryFn: () => listFn({ data: { post_id: postId } }),
  });

  const mut = useMutation({
    mutationFn: (body: string) => addFn({ data: { post_id: postId, body } }),
    onMutate: async (body: string) => {
      await qc.cancelQueries({ queryKey: ["comments", postId] });
      const prev = qc.getQueryData<any[]>(["comments", postId]);
      const optimistic = {
        id: `temp-${Date.now()}`,
        body,
        created_at: new Date().toISOString(),
        user: {
          handle: user?.user_metadata?.handle ?? "you",
          display_name: user?.user_metadata?.display_name ?? "You",
          avatar_url: user?.user_metadata?.avatar_url ?? null,
        },
      };
      qc.setQueryData(["comments", postId], [optimistic, ...(prev ?? [])]);
      setText("");
      return { prev };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["comments", postId], ctx.prev);
      toast.error(e?.message ?? "Could not post comment");
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["comments", postId] }),
  });

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end" role="dialog" aria-modal="true">
      <button aria-label="Close" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative max-h-[75dvh] rounded-t-3xl bg-background text-foreground shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <p className="font-display text-sm font-bold">Comments</p>
          <button onClick={onClose} aria-label="Close comments" className="grid h-8 w-8 place-items-center rounded-full bg-surface">
            <X className="h-4 w-4" />
          </button>
        </div>
        {/* Post context — so users keep seeing what they're commenting on */}
        <div className="flex gap-3 border-b border-border bg-surface/40 px-4 py-3">
          {post.creator.avatar_url ? (
            <img src={post.creator.avatar_url} alt="" className="h-9 w-9 flex-shrink-0 rounded-full object-cover" />
          ) : (
            <span className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-full bg-surface text-xs font-bold">
              {post.creator.display_name.charAt(0)}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">
              @{post.creator.handle}
              {post.creator.verified && <VerifiedBadge className="ml-1 inline-block h-3 w-3 align-[-2px]" />}
            </p>
            <p className="mt-0.5 font-display text-sm font-bold leading-tight">{post.title}</p>
            {post.caption && (
              <>
                <p className={`mt-0.5 text-xs text-muted-foreground ${showFullCaption ? "" : "line-clamp-2"}`}>{post.caption}</p>
                {post.caption.length > 90 && (
                  <button
                    onClick={() => setShowFullCaption((v) => !v)}
                    className="mt-0.5 text-[11px] font-semibold text-primary"
                  >
                    {showFullCaption ? "Show less" : "Show more"}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className="max-h-[50dvh] overflow-y-auto px-4">
          {q.isLoading && <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>}
          <ul className="divide-y divide-border">
            {(q.data ?? []).map((c: any) => (
              <li key={c.id} className="flex gap-3 py-3">
                {c.user.avatar_url ? (
                  <img src={c.user.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
                ) : (
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-surface text-xs font-bold">{c.user.display_name.charAt(0)}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold">{c.user.display_name} <span className="font-normal text-muted-foreground">@{c.user.handle}</span></p>
                  <p className="text-sm">{c.body}</p>
                </div>
              </li>
            ))}
            {q.data?.length === 0 && (
              <li className="py-6 text-center text-xs text-muted-foreground">Be the first to comment.</li>
            )}
          </ul>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            requireAuth(() => {
              if (!text.trim()) return;
              mut.mutate(text.trim());
            });
          }}
          className="flex items-center gap-2 border-t border-border px-3 py-3"
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Add a comment…"
            className="flex-1 rounded-full bg-surface px-4 py-2.5 text-sm focus:outline-none"
          />
          <button
            type="submit"
            disabled={mut.isPending || !text.trim()}
            className="grid h-10 w-10 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
            aria-label="Send"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );
}

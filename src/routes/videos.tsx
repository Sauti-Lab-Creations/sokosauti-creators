import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Heart,
  MessageCircle,
  Volume2,
  VolumeX,
  Sparkles,
  ChevronLeft,
  Eye,
  Flag,
  X,
  Send,
} from "lucide-react";
import { z } from "zod";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { recordPostView } from "@/lib/postViews.functions";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { toast } from "sonner";
import { listPosts, toggleLike, toggleSubscribe, listComments, addComment, toggleCommentLike, type FeedPost, type FeedComment } from "@/lib/posts.functions";
import { toggleFollow } from "@/lib/creator-profile.functions";
import { formatCount } from "@/lib/creator-data";
import { feedCaption } from "@/lib/feed-caption";
import { useSession } from "@/hooks/use-session";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { publishPostMetricsRefresh, usePostMetrics } from "@/hooks/use-notifications";
import { useWatchTracker } from "@/hooks/use-watch-tracker";
import { usePersonalFeed } from "@/hooks/use-personal-feed";
import { noteAttention, noteImpression, SIGNAL, tastePayload } from "@/lib/feed-taste";
import { AdaptiveVideo } from "@/components/AdaptiveVideo";
import { BottomNav } from "@/components/AppShell";
import { CommentsPanel } from "@/components/CommentsPanel";
import { ReportSheet } from "@/components/report/ReportSheet";


const watchQuery = queryOptions({
  queryKey: ["posts", "watch"],
  queryFn: async (): Promise<{ posts: FeedPost[]; unavailable: boolean }> => {
    try {
      const posts = await listPosts({ data: { scope: "watch", taste: tastePayload(getAnonViewerKey()) } });
      return { posts, unavailable: false };
    } catch (error) {
      console.error("listPosts(watch) failed", error);
      return { posts: [], unavailable: true };
    }
  },
  retry: false,
  // Re-rank for this viewer on every visit; usePersonalFeed keeps the slides
  // already reached in place, so a refresh never yanks the current video.
  staleTime: 30_000,
  refetchOnMount: "always",
});
const VideoSearchSchema = z.object({ p: z.string().uuid().optional() });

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
  validateSearch: (s) => VideoSearchSchema.parse(s),
  loader: ({ context }) => context.queryClient.ensureQueryData(watchQuery),
  component: VideosPage,
  errorComponent: () => (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black px-6 text-center text-white">
      <div>
        <h1 className="text-xl font-bold">Undergoing System Maintenance</h1>
        <p className="mt-2 text-sm text-white/70">We will be back soon. Thank you for your patience.</p>
      </div>
    </div>
  ),
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

type Tab = "explore" | "foryou" | "following";

function isPlayableVideoUrl(value: string | null | undefined) {
  return !!value && /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i.test(value);
}

function VideosPage() {
  const { data } = useSuspenseQuery(watchQuery);
  const posts = data.posts;
  const { p: sharedPostId } = Route.useSearch();
  const [tab, setTab] = useState<Tab>("foryou");
  const { followingIds, subscribedCreatorIds } = useMyInteractions();
  const navigate = useNavigate();
  const [muted, setMuted] = useState(true);

  const ranked = useMemo(() => {
    const playable = posts.filter((p) => isPlayableVideoUrl(p.trailer_url));
    const scoped = tab === "following"
      ? playable.filter((p) => followingIds.has(p.creator.id) || subscribedCreatorIds.has(p.creator.id))
      : tab === "explore"
        ? [...playable].reverse()
        : playable;
    if (!sharedPostId) return scoped;
    const selected = playable.find((p) => p.id === sharedPostId);
    return selected ? [selected, ...scoped.filter((p) => p.id !== selected.id)] : scoped;
  }, [posts, tab, followingIds, subscribedCreatorIds, sharedPostId]);
  // For You: when a video holds the viewer, similar ones are lined up next.
  const { items: list, markReached } = usePersonalFeed(ranked, {
    lookahead: 0,
    resetKey: tab,
    pull: tab === "foryou" ? 3 : 0,
  });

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
            {data.unavailable ? (
              <div>
                <p className="font-semibold text-white">Undergoing System Maintenance</p>
                <p className="mt-1 text-xs">We will be back soon. Thank you for your patience.</p>
              </div>
            ) : (
              <div>
                <p className="font-semibold">No videos here yet</p>
                <p className="mt-1 text-xs">{tab === "following" ? "Follow creators to see their work." : "Check back soon."}</p>
              </div>
            )}
          </div>
        ) : (
          list.map((p, i) => (
            <VideoSlide
              key={p.id}
              post={p}
              muted={muted}
              priority={i === 0}
              nextSrc={list[i + 1]?.trailer_url ?? undefined}
              onActive={() => markReached(i)}
            />
          ))

        )}
      </div>
      <BottomNav dark />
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

function VideoSlide({
  post,
  muted,
  priority,
  nextSrc,
  onActive,
}: {
  post: FeedPost;
  muted: boolean;
  priority: boolean;
  nextSrc?: string;
  onActive: () => void;
}) {
  const recordView = useServerFn(recordPostView);
  const ref = useRef<HTMLDivElement>(null);
  const vref = useRef<HTMLVideoElement>(null);
  const viewed = useRef(false);
  const { flush: flushWatch } = useWatchTracker(post.id, vref, { post, inGrid: false });
  const onActiveRef = useRef(onActive);
  onActiveRef.current = onActive;
  const [active, setActive] = useState(priority);
  // Lift metrics to the slide level so the realtime channel stays alive even
  // when the comments panel is open (which unmounts SlideRail). Only the
  // on-screen slide subscribes, so the feed doesn't open dozens of channels.
  const metrics = usePostMetrics(post.id, { likes: post.likes, comments: post.comments, views: post.views }, active);
  const [commentsOpen, setCommentsOpen] = useState(false);
  // Only warm the next slide once THIS slide has enough buffered to play
  // through — otherwise the next-slide preload steals bandwidth mid-playback
  // and the current video stalls on weak connections.
  const [canWarmNext, setCanWarmNext] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const src = post.trailer_url ?? undefined;
  const poster = post.cover_url || undefined;
  const posterIsVideo = !!poster && /\.(mp4|m4v|mov|webm)(\?|$)/i.test(poster);
  const shouldMountVideo = !!src && active;

  const recordVisibleView = useCallback(async () => {
    try {
      const result = await recordView({ data: { postId: post.id, anonKey: getAnonViewerKey() } });
      await publishPostMetricsRefresh({ postId: post.id, views: result.views });
    } catch {
      // Keep playback smooth; the next poll/realtime event will refresh metrics.
    }
  }, [post.id, recordView]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        const v = vref.current;
        const isActive = e.isIntersecting && e.intersectionRatio > 0.6;
        setActive(isActive);
        if (isActive) {
          onActiveRef.current();
          noteImpression(post.id);
          if (!viewed.current) {
            viewed.current = true;
            void recordVisibleView();
          }
        } else if (v) {
          v.pause();
          flushWatch();
          setCanWarmNext(false);
        }
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [recordVisibleView, flushWatch, post.id]);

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

  // Note: don't auto-close comments when `active` flips — the mobile keyboard
  // shrinks dvh on input focus, which briefly drops the section's intersection
  // ratio and would close the panel right as the user hits send.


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
      {/* Video stage — shrinks to top 45dvh when comments open */}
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
            <SlideRail
              post={post}
              metrics={metrics}
              onOpenComments={() => {
                noteAttention(post, SIGNAL.open);
                setCommentsOpen(true);
              }}
              captionExpanded={captionExpanded}
            />
            <div className="absolute inset-x-0 bottom-20 z-20 px-3 pr-16 text-white">
              <SubscribeButton post={post} />
              <div className="mt-2">
                <p className="text-sm font-semibold [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
                  {post.creator.handle}
                  {post.creator.verified && <VerifiedBadge className="ml-1 inline-block h-3.5 w-3.5 align-[-2px]" />}
                </p>
                <CaptionBlock
                  body={feedCaption(post)}
                  expanded={captionExpanded}
                  onToggle={() => setCaptionExpanded((v) => !v)}
                />
                {post.collab_brand && (
                  <span className="mt-1 inline-flex rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold uppercase backdrop-blur-md">
                    Paid · {post.collab_brand}
                  </span>
                )}
              </div>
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


function SlideRail({ post, metrics, onOpenComments, captionExpanded }: { post: FeedPost; metrics: { likes: number; comments: number; views: number }; onOpenComments: () => void; captionExpanded: boolean }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { likedPostIds, followingIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const qc = useQueryClient();

  const likeFn = useServerFn(toggleLike);
  const followFn = useServerFn(toggleFollow);

  const liked = likedPostIds.has(post.id);
  const following = followingIds.has(post.creator.id);
  const [reportOpen, setReportOpen] = useState(false);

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

  const onShare = async () => {
    noteAttention(post, SIGNAL.share);
    const url = window.location.origin + "/videos?p=" + post.id;
    try {
      if (navigator.share) await navigator.share({ title: post.title, text: `Watch ${post.title} on SokoSauti`, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch {}
  };

  return (
    <div className={`absolute left-1 z-20 flex flex-col items-start gap-3 pl-1 transition-[bottom] duration-200 ${captionExpanded ? "bottom-[19rem]" : "bottom-52"}`}>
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
            onClick={() =>
              requireAuth(() => {
                noteAttention(post, SIGNAL.follow);
                followMut.mutate();
              })
            }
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
        onClick={() =>
          requireAuth(() => {
            if (!liked) noteAttention(post, SIGNAL.like);
            likeMut.mutate();
          })
        }
      />
      <RailButton
        icon={<MessageCircle className="h-6 w-6" />}
        label={formatCount(metrics.comments)}
        onClick={onOpenComments}
      />
      <RailButton
        icon={<Eye className="h-6 w-6" />}
        label={formatCount(metrics.views)}
        onClick={() => {}}
      />
      <RailButton icon={<KiteShareIcon className="h-6 w-6" />} label="Share" onClick={onShare} />
      {user?.id !== post.creator.id && (
        <RailButton
          icon={<Flag className="h-5 w-5" />}
          label="Report"
          onClick={() => setReportOpen(true)}
        />
      )}
      {reportOpen && (
        <ReportSheet
          subjects={[
            {
              type: "post",
              id: post.id,
              label: "This video",
              name: post.title || `Video by @${post.creator.handle}`,
            },
            {
              type: "profile",
              id: post.creator.id,
              label: `@${post.creator.handle}'s account`,
              name: post.creator.display_name,
            },
          ]}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}

function SubscribeButton({ post }: { post: FeedPost }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { subscribedCreatorIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const qc = useQueryClient();
  const subFn = useServerFn(toggleSubscribe);
  const subscribed = subscribedCreatorIds.has(post.creator.id);
  const requireAuth = (fn: () => void) => {
    if (!user) { navigate({ to: "/auth" }); return; }
    fn();
  };
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onSuccess: () => { invalidate(); qc.invalidateQueries({ queryKey: ["videos-feed"] }); },
  });
  if (post.type !== "Video") return null;
  return (
    <button
      onClick={() =>
        requireAuth(() => {
          if (!subscribed) noteAttention(post, SIGNAL.follow);
          subMut.mutate();
        })
      }
      className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
        subscribed ? "bg-white/20 text-white" : "bg-primary text-primary-foreground"
      }`}
    >
      <span className="flex items-center gap-1"><Sparkles className="h-3 w-3" />{subscribed ? "Subscribed" : "Subscribe"}</span>
    </button>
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

function CaptionBlock({ body, expanded, onToggle }: { body: string; expanded: boolean; onToggle: () => void }) {
  const navigate = useNavigate();
  if (!body) return null;
  const isLong = body.length > 60 || body.includes("\n");
  // Split on @handle mentions (letters, numbers, underscore, dot)
  const parts = body.split(/(@[A-Za-z0-9_.]+)/g);
  return (
    <div className="mt-0.5">
      <p
        className={`whitespace-pre-wrap text-xs text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)] ${
          expanded ? "max-h-32 overflow-y-auto pr-1" : "line-clamp-1"
        }`}
      >
        {parts.map((part, i) => {
          if (/^@[A-Za-z0-9_.]+$/.test(part)) {
            const handle = part.slice(1);
            return (
              <button
                key={i}
                type="button"
                onClick={(e) => { e.stopPropagation(); navigate({ to: "/c/$handle", params: { handle } }); }}
                className="font-semibold text-primary hover:underline"
              >
                {part}
              </button>
            );
          }
          return <span key={i}>{part}</span>;
        })}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
          className="text-xs font-semibold text-white/80 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]"
        >
          {expanded ? "less" : "… more"}
        </button>
      )}
    </div>
  );
}

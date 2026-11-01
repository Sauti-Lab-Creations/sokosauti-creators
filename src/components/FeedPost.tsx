import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bookmark, Eye, Heart, MessageCircle, MoreHorizontal, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { toggleLike, toggleSave, toggleSubscribe, type FeedPost as FeedPostData } from "@/lib/posts.functions";
import { toggleFollow } from "@/lib/creator-profile.functions";
import { formatCount } from "@/lib/creator-data";
import { feedCaption } from "@/lib/feed-caption";
import { LOCATION_ENABLED, POST_MENU } from "@/components/create/flags";
import { t as tp } from "@/components/posts/copy";
import { CarouselDots } from "@/components/posts/CarouselIndicator";
import { openPostOptions } from "@/components/posts/postActions";
import { targetFromFeed } from "@/components/posts/postOptions";
import { useSession } from "@/hooks/use-session";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { publishPostMetricsRefresh, usePostMetrics } from "@/hooks/use-notifications";
import { noteAttention, SIGNAL } from "@/lib/feed-taste";
import { ContentCard } from "./ContentCard";
import { CommentsPanel } from "./CommentsPanel";
import { KiteShareIcon } from "./KiteShareIcon";
import { labelOf } from "@/lib/paidLabel";
import { displayTitle, postPath } from "@/lib/vocabulary";
import { FeedPaidHeader } from "./PaidLabel";
import { ReportSheet } from "./report/ReportSheet";

function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)}m ago`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)} ${Math.floor(h) === 1 ? "hour" : "hours"} ago`;
  const d = h / 24;
  if (d < 7) return `${Math.floor(d)} ${Math.floor(d) === 1 ? "day" : "days"} ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * A full-bleed home feed post: creator header, edge-to-edge media, action
 * row with SokoSauti metrics (likes, comments, views, save), caption and
 * age. Everything happens inline, except seeing all of the media: a tap on a
 * photo, or a video's Full chip, opens the post sheet (ContentCard), since the
 * card fills its 4:5 to 1.91:1 box and trims a taller or wider one.
 */
export function FeedPost({
  post,
  initialRatio,
}: {
  post: FeedPostData;
  /** The media box before it loads, when the caller knows its shape (JustPosted). */
  initialRatio?: number;
}) {
  const { user } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  // The title as people read it: an old automatic "Reel by …" on a Home video reads "Video by …".
  const title = displayTitle(post);
  const { likedPostIds, followingIds, savedPostIds, subscribedCreatorIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();

  const likeFn = useServerFn(toggleLike);
  const saveFn = useServerFn(toggleSave);
  const followFn = useServerFn(toggleFollow);
  const subFn = useServerFn(toggleSubscribe);

  const [liked, setLiked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [following, setFollowing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [likeDelta, setLikeDelta] = useState(0);
  const [captionOpen, setCaptionOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [burst, setBurst] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  // A carousel's photo on screen (ContentCard's onSlide), for the dots in the action row.
  const [slide, setSlide] = useState(0);
  const slideCount =
    post.type === "Photo" && post.slides && post.slides.length > 1 ? post.slides.length : 0;

  useEffect(() => { setLiked(likedPostIds.has(post.id)); setLikeDelta(0); }, [likedPostIds, post.id]);
  useEffect(() => { setSaved(savedPostIds.has(post.id)); }, [savedPostIds, post.id]);
  useEffect(() => { setFollowing(followingIds.has(post.creator.id)); }, [followingIds, post.creator.id]);
  useEffect(() => { setSubscribed(subscribedCreatorIds.has(post.creator.id)); }, [subscribedCreatorIds, post.creator.id]);

  // Only the posts on screen keep live metrics, so the feed doesn't open a
  // realtime channel per post.
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const metrics = usePostMetrics(post.id, { likes: post.likes, comments: post.comments, views: post.views }, visible);

  const requireAuth = (cb: () => void) => {
    if (!user) { toast("Sign in to continue"); navigate({ to: "/auth" }); return; }
    cb();
  };

  const likeMut = useMutation({
    mutationFn: () => likeFn({ data: { post_id: post.id } }),
    onMutate: () => {
      setLiked((v) => !v);
      setLikeDelta((d) => d + (liked ? -1 : 1));
    },
    onError: () => {
      setLiked((v) => !v);
      setLikeDelta((d) => d + (liked ? 1 : -1));
      toast.error("Could not save");
    },
    onSettled: () => {
      invalidate();
      void publishPostMetricsRefresh({ postId: post.id });
      qc.invalidateQueries({ queryKey: ["posts", "home"] });
    },
  });
  const saveMut = useMutation({
    mutationFn: () => saveFn({ data: { post_id: post.id } }),
    onMutate: () => setSaved((v) => !v),
    onError: () => { setSaved((v) => !v); toast.error("Could not save"); },
    onSettled: () => invalidate(),
  });
  const followMut = useMutation({
    mutationFn: () => followFn({ data: { creator_id: post.creator.id } }),
    onMutate: () => setFollowing((v) => !v),
    onError: () => { setFollowing((v) => !v); toast.error("Could not follow"); },
    onSettled: () => invalidate(),
  });
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onMutate: () => setSubscribed((v) => !v),
    onError: () => { setSubscribed((v) => !v); toast.error("Could not subscribe"); },
    onSettled: () => invalidate(),
  });

  const like = () =>
    requireAuth(() => {
      if (!liked) noteAttention(post, SIGNAL.like);
      likeMut.mutate();
    });
  const likeFromDoubleTap = () => {
    setBurst(true);
    window.setTimeout(() => setBurst(false), 700);
    if (!liked) like();
  };

  const onShare = async () => {
    noteAttention(post, SIGNAL.share);
    const url = window.location.origin + postPath(post);
    try {
      if (navigator.share)
        await navigator.share({ title, text: `View ${title} on SokoSauti`, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch { /* user dismissed the share sheet */ }
  };

  const goToProfile = () => navigate({ to: "/c/$handle", params: { handle: post.creator.handle } });
  const isOwn = !!user && user.id === post.creator.id;
  const caption = feedCaption(post);
  const captionLong = caption.length > 90 || caption.includes("\n");
  const likes = Math.max(0, metrics.likes + likeDelta);

  return (
    <article ref={ref} className="bg-background">
      {/* Creator header */}
      <header className="flex items-center gap-3 px-4 py-2.5">
        <button type="button" onClick={goToProfile} className="shrink-0" aria-label={`${post.creator.display_name}'s profile`}>
          {post.creator.avatar_url ? (
            <img src={post.creator.avatar_url} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-primary/70" />
          ) : (
            <span className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated text-xs font-bold ring-2 ring-primary/70">
              {post.creator.display_name.charAt(0)}
            </span>
          )}
        </button>
        <FeedPaidHeader
          label={labelOf(post)}
          creator={post.creator}
          displayName={post.creator.display_name}
          postId={post.id}
          postName={title || `Post by @${post.creator.handle}`}
          location={LOCATION_ENABLED ? post.location : null}
          onProfile={goToProfile}
        />
        {!isOwn && (
          post.type === "Video" ? (
            <button
              type="button"
              onClick={() => requireAuth(() => { if (!subscribed) noteAttention(post, SIGNAL.follow); subMut.mutate(); })}
              className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold ${
                subscribed ? "bg-surface text-foreground" : "bg-primary text-primary-foreground"
              }`}
            >
              <Sparkles className="h-3 w-3" />
              {subscribed ? "Subscribed" : "Subscribe"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => requireAuth(() => { if (!following) noteAttention(post, SIGNAL.follow); followMut.mutate(); })}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold ${
                following ? "bg-surface text-foreground" : "bg-primary text-primary-foreground"
              }`}
            >
              {following ? "Following" : "Follow"}
            </button>
          )
        )}
        {!isOwn ? (
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            aria-label="Report"
            className="-mr-2 grid h-11 w-9 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-surface"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
        ) : POST_MENU ? (
          // Your own post: Post options (create-v3 3.1), a 48 px target.
          <button
            type="button"
            onClick={() =>
              openPostOptions(
                { ...targetFromFeed(post), likes, comments: metrics.comments },
                "home",
              )
            }
            aria-label={tp("options.a11y")}
            className="-mr-3 grid h-12 w-12 shrink-0 place-items-center rounded-full text-muted-foreground active:bg-surface"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
        ) : null}
      </header>

      {/* Media, edge to edge */}
      <div className="relative">
        <ContentCard
          post={post}
          variant="feed"
          onDoubleTap={likeFromDoubleTap}
          initialRatio={initialRatio}
          onSlide={setSlide}
        />
        {burst && (
          <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center">
            <Heart className="h-24 w-24 fill-primary text-primary drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)] animate-in zoom-in-50 fade-in duration-300" />
          </div>
        )}
      </div>

      {/* Action row */}
      <div className="flex items-center gap-1 px-2 pt-1">
        <ActionButton
          icon={<Heart className={`h-6 w-6 ${liked ? "fill-primary text-primary" : ""}`} />}
          label={formatCount(likes)}
          onClick={like}
          aria={liked ? "Unlike" : "Like"}
        />
        <ActionButton
          icon={<MessageCircle className="h-6 w-6" />}
          label={formatCount(metrics.comments)}
          onClick={() => { noteAttention(post, SIGNAL.open); setCommentsOpen(true); }}
          aria="Comments"
        />
        <ActionButton icon={<KiteShareIcon className="h-6 w-6" />} label="" onClick={onShare} aria="Share" />
        {/* Views only mean something for reels and videos; photos stay clean. */}
        {(post.type === "Reel" || post.type === "Video") && (
          <ActionButton icon={<Eye className="h-6 w-6" />} label={formatCount(metrics.views)} onClick={() => {}} aria="Views" />
        )}
        {/* A carousel's dots sit here, between Share and Save, as Instagram's do: a row of their own
            under the card made a 4:5 carousel 20 px taller than a photo's card (home-fit). */}
        {slideCount ? (
          <div className="flex min-w-0 flex-1 justify-center overflow-hidden">
            <CarouselDots index={slide} count={slideCount} inActions />
          </div>
        ) : (
          <div className="flex-1" />
        )}
        <button
          type="button"
          onClick={() => requireAuth(() => { if (!saved) noteAttention(post, SIGNAL.save); saveMut.mutate(); })}
          aria-label={saved ? "Unsave" : "Save"}
          className="grid h-11 w-11 place-items-center rounded-full active:bg-surface"
        >
          <Bookmark className={`h-6 w-6 ${saved ? "fill-primary text-primary" : ""}`} />
        </button>
      </div>

      {/* Caption + age */}
      <div className="px-4 pb-4">
        {caption && (
          <p className={`text-sm leading-snug ${captionOpen ? "whitespace-pre-wrap" : "line-clamp-2"}`}>
            <button type="button" onClick={goToProfile} className="font-semibold">
              {post.creator.handle}
            </button>{" "}
            {caption}
          </p>
        )}
        {caption && captionLong && (
          <button type="button" onClick={() => setCaptionOpen((v) => !v)} className="text-sm text-muted-foreground">
            {captionOpen ? "less" : "more"}
          </button>
        )}
        <p className="mt-1 text-xs text-muted-foreground">{timeAgo(post.created_at)}</p>
      </div>

      {reportOpen && (
        <ReportSheet
          subjects={[
            {
              type: "post",
              id: post.id,
              label: "This post",
              name: title || `Post by @${post.creator.handle}`,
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

      {commentsOpen && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60" onClick={() => setCommentsOpen(false)}>
          <div className="flex h-[75dvh] w-full max-w-[480px] flex-col" onClick={(e) => e.stopPropagation()}>
            <CommentsPanel postId={post.id} onClose={() => setCommentsOpen(false)} />
          </div>
        </div>
      )}
    </article>
  );
}

function ActionButton({ icon, label, onClick, aria }: { icon: React.ReactNode; label: string; onClick: () => void; aria: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={aria}
      className="flex h-11 items-center gap-1.5 rounded-full px-2.5 active:bg-surface"
    >
      {icon}
      {label && <span className="text-sm font-semibold tabular-nums">{label}</span>}
    </button>
  );
}

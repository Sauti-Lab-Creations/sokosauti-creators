import {
  Heart,
  MessageCircle,
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flag,
  MoreHorizontal,
  Send,
  Reply,
} from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import { queryOptions } from "@tanstack/react-query";
import { useSession } from "@/hooks/use-session";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { formatCount } from "@/lib/creator-data";
import { toggleLike, toggleSubscribe, toggleSave, getPostMedia, listComments, addComment, toggleCommentLike, listPosts, type FeedPost, type FeedComment } from "@/lib/posts.functions";
import { toggleFollow } from "@/lib/creator-profile.functions";
import { ContentCard } from "./ContentCard";
import { FEED_FRAMES, MEDIA_SHAPE_ENABLED, POST_MENU } from "@/components/create/flags";
import { t as tp } from "@/components/posts/copy";
import { PhotoMatte } from "@/components/posts/PhotoMatte";
import { CarouselCounter, CarouselDots } from "@/components/posts/CarouselIndicator";
import { displayTitle, postPath } from "@/lib/vocabulary";
import { openPostOptions, usePatched, useWhenDeleted } from "@/components/posts/postActions";
import { targetFromFeed } from "@/components/posts/postOptions";
import { DETAIL_MAX_HEIGHT_DVH, detailFrame, viewFit, type FrameKind } from "@/lib/media/frames";
import { captionEdited, storedSize } from "@/lib/media/storedShape";
import { timeAgo } from "@/lib/timeAgo";
import { ReportSheet, type ReportSubject } from "./report/ReportSheet";
import { DetailPaidRow } from "./PaidLabel";
import { labelOf } from "@/lib/paidLabel";
import { useWatchTracker } from "@/hooks/use-watch-tracker";
import { noteAttention, similarity, SIGNAL, tastePayload } from "@/lib/feed-taste";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { MAX_COMMENT_LENGTH } from "@/lib/posts.shared";
import { userFacingMessage } from "@/lib/userFacingError";

const exploreQuery = queryOptions({
  queryKey: ["posts", "explore"],
  queryFn: () => listPosts({ data: { scope: "home", taste: tastePayload(getAnonViewerKey()) } }),
});

/**
 * A carousel's previous / next buttons in the sheet: in the accessibility tree always (the keyboard
 * and TalkBack, which takes swipes for itself), drawn over the photo for a mouse or once focused,
 * never over a touch screen's photo (a swipe moves it there).
 */
const SLIDE_NAV =
  "sr-only focus-visible:not-sr-only pointer-fine:not-sr-only focus-visible:absolute pointer-fine:absolute focus-visible:top-1/2 pointer-fine:top-1/2 focus-visible:z-20 pointer-fine:z-20 focus-visible:grid pointer-fine:grid focus-visible:h-8 pointer-fine:h-8 focus-visible:w-8 pointer-fine:w-8 focus-visible:-translate-y-1/2 pointer-fine:-translate-y-1/2 focus-visible:place-items-center pointer-fine:place-items-center focus-visible:rounded-full pointer-fine:rounded-full focus-visible:bg-black/55 pointer-fine:bg-black/55 focus-visible:text-white pointer-fine:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white aria-disabled:opacity-40";

export function PostDetailSheet({
  post: given,
  onClose,
  initialSlide = 0,
}: {
  post: FeedPost;
  onClose: () => void;
  /**
   * A carousel's photo to open at: the one Home's card showed when it was tapped, so the photo whose
   * part the card trimmed is the one shown whole (owner, 1 Nov 2026: "Tapping ... the post shows all
   * of it").
   */
  initialSlide?: number;
}) {
  // The caption and title as last edited here (Edit caption, 3.7).
  const post = usePatched(given);
  // The title as people read it: an old automatic "Reel by …" on a Home video reads "Video by …".
  const title = displayTitle(post);
  const { user } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { likedPostIds, followingIds, savedPostIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const [liked, setLiked] = useState(false);
  const [following, setFollowing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [expandCaption, setExpandCaption] = useState(false);
  const [slideIdx, setSlideIdx] = useState(() =>
    Math.max(0, Math.min(Math.trunc(initialSlide) || 0, (post.slides?.length ?? 1) - 1)),
  );
  const [commentText, setCommentText] = useState("");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const [reporting, setReporting] = useState<ReportSubject[] | null>(null);
  const reportComment = (c: FeedComment) =>
    c.user.id === user?.id || c.id.startsWith("temp-")
      ? undefined
      : () =>
          setReporting([{ type: "comment", id: c.id, name: `Comment by ${c.user.display_name}` }]);
  const videoRef = useRef<HTMLVideoElement>(null);
  useWatchTracker(post.id, videoRef, { post, inGrid: false });
  // Deleted (from this sheet's Post options, or anywhere): the sheet closes (create-v3 3.5).
  useWhenDeleted(post.id, onClose);

  useEffect(() => { setLiked(likedPostIds.has(post.id)); }, [likedPostIds, post.id]);
  useEffect(() => { setFollowing(followingIds.has(post.creator.id)); }, [followingIds, post.creator.id]);
  useEffect(() => { setSaved(savedPostIds.has(post.id)); }, [savedPostIds, post.id]);

  const likeFn = useServerFn(toggleLike);
  const followFn = useServerFn(toggleFollow);
  const saveFn = useServerFn(toggleSave);
  const subFn = useServerFn(toggleSubscribe);
  const mediaFn = useServerFn(getPostMedia);
  const listCommentsFn = useServerFn(listComments);
  const addCommentFn = useServerFn(addComment);
  const commentLikeFn = useServerFn(toggleCommentLike);

  const likeMut = useMutation({
    mutationFn: () => likeFn({ data: { post_id: post.id } }),
    onMutate: () => setLiked((v) => !v),
    onError: () => { setLiked((v) => !v); toast.error("Could not save"); },
    onSettled: () => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["posts", "home"] });
      qc.invalidateQueries({ queryKey: ["posts", "watch"] });
    },
  });
  const followMut = useMutation({
    mutationFn: () => followFn({ data: { creator_id: post.creator.id } }),
    onMutate: () => setFollowing((v) => !v),
    onError: () => { setFollowing((v) => !v); toast.error("Could not follow"); },
    onSettled: () => invalidate(),
  });
  const saveMut = useMutation({
    mutationFn: () => saveFn({ data: { post_id: post.id } }),
    onMutate: () => setSaved((v) => !v),
    onError: () => { setSaved((v) => !v); toast.error("Could not save"); },
    onSettled: () => invalidate(),
  });
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onSettled: () => invalidate(),
  });

  const requireAuth = (cb: () => void) => {
    if (!user) { toast("Sign in to continue"); navigate({ to: "/auth" }); return; }
    cb();
  };

  const onShare = async () => {
    noteAttention(post, SIGNAL.share);
    const url = typeof window !== "undefined" ? window.location.origin + postPath(post) : "";
    try {
      if (typeof navigator !== "undefined" && navigator.share)
        await navigator.share({ title, text: `View ${title} on SokoSauti`, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch {}
  };

  const isReel = post.type === "Reel";
  const isVideo = post.type === "Video";
  const isMotion = isReel || isVideo;
  const hasSlides = post.type === "Photo" && post.slides && post.slides.length > 1;
  const slides = hasSlides ? post.slides : [];
  // Another photo of the carousel by a swipe, the buttons or the Left / Right keys.
  const goSlide = (i: number) => setSlideIdx(Math.max(0, Math.min(slides.length - 1, i)));
  const onSlideKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    goSlide(slideIdx + (e.key === "ArrowRight" ? 1 : -1));
  };

  // The media's box (create-v3 1.5): its own shape within the kind's limits, contained, at most
  // 72dvh tall, so this is where a viewer sees a tall Reel whole. Measured on load (a carousel by
  // slide 1); 4:5, or 16:9 for a Video, until then.
  // With migration 0025 the stored size gives the box its shape before the media loads.
  const [mediaSize, setMediaSize] = useState<{ w: number; h: number } | null>(() =>
    storedSize(given),
  );
  const noteSize = (w: number, h: number) => {
    if (w > 0 && h > 0) setMediaSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
  };
  const frameKind: FrameKind = isReel
    ? "Reel"
    : isVideo
      ? "Video"
      : post.type === "Write"
        ? "Write"
        : "Photo";
  const frame = detailFrame(frameKind, mediaSize?.w ?? 0, mediaSize?.h ?? 0);
  // Every photo is shown whole (contain), GIF slides too, in a box of its own shape within 9:16 to
  // 1.91:1, larger than Home's 4:5 card: this is where a viewer sees all of what Home's card trims
  // (owner, 1 Nov 2026, "B Instagram 4:5"). One whose file isn't the box's shape (a photo taller than
  // 9:16, a carousel's photo of another shape, a GIF) sits on the plain black matte.
  const [slideRatios, setSlideRatios] = useState<Record<number, number>>({});
  const noteSlide = (i: number, w: number, h: number) => {
    if (i === 0) noteSize(w, h);
    if (w > 0 && h > 0) setSlideRatios((r) => (r[i] === w / h ? r : { ...r, [i]: w / h }));
  };
  const filled = (raw: number | undefined) =>
    !isMotion && viewFit(raw, mediaSize ? frame.ratio : null) === "contain";

  const { data: mediaData } = useQuery({
    queryKey: ["post-media", post.id, user?.id ?? "anon"],
    queryFn: () => mediaFn({ data: { post_id: post.id } }),
    enabled: !!user && isMotion,
    staleTime: 5 * 60 * 1000,
  });
  const trailer = mediaData?.media_url ?? post.trailer_url ?? undefined;

  const commentsQ = useQuery({
    queryKey: ["comments", post.id, user?.id ?? "anon"],
    queryFn: () => listCommentsFn({ data: { post_id: post.id, viewer_id: user?.id ?? null } }),
    enabled: commentsOpen,
  });
  const commentMut = useMutation({
    mutationFn: (vars: { body: string; parent_id: string | null }) =>
      addCommentFn({ data: { post_id: post.id, body: vars.body, parent_id: vars.parent_id ?? undefined } }),
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: ["comments", post.id, user?.id ?? "anon"] });
      const key = ["comments", post.id, user?.id ?? "anon"];
      const prev = qc.getQueryData<FeedComment[]>(key);
      const optimistic: FeedComment = {
        id: `temp-${Date.now()}`,
        body: vars.body,
        created_at: new Date().toISOString(),
        parent_id: vars.parent_id,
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
      setCommentText("");
      setReplyTo(null);
      return { prev };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["comments", post.id, user?.id ?? "anon"], ctx.prev);
      toast.error(userFacingMessage(e, "Could not post your comment. Try again."));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["comments", post.id] });
      qc.invalidateQueries({ queryKey: ["posts", "home"] });
      qc.invalidateQueries({ queryKey: ["posts", "watch"] });
    },
  });
  const commentLikeMut = useMutation({
    mutationFn: (comment_id: string) => commentLikeFn({ data: { comment_id } }),
    onMutate: async (comment_id) => {
      const key = ["comments", post.id, user?.id ?? "anon"];
      const prev = qc.getQueryData<FeedComment[]>(key);
      qc.setQueryData<FeedComment[]>(key, (list) =>
        (list ?? []).map((c) =>
          c.id === comment_id
            ? { ...c, liked_by_me: !c.liked_by_me, like_count: c.like_count + (c.liked_by_me ? -1 : 1) }
            : c,
        ),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["comments", post.id, user?.id ?? "anon"], ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["comments", post.id] }),
  });

  const { topLevel, repliesByParent } = useMemo(() => {
    const all = (commentsQ.data ?? []) as FeedComment[];
    const topLevel = all.filter((c) => !c.parent_id).slice().reverse(); // oldest first
    const repliesByParent = new Map<string, FeedComment[]>();
    all.forEach((c) => {
      if (c.parent_id) {
        const arr = repliesByParent.get(c.parent_id) ?? [];
        arr.push(c);
        repliesByParent.set(c.parent_id, arr);
      }
    });
    // replies oldest first
    repliesByParent.forEach((arr) => arr.reverse());
    return { topLevel, repliesByParent };
  }, [commentsQ.data]);


  const captionShort = (post.caption || "").split("\n")[0];
  const captionIsLong = (post.caption || "").length > 80 || (post.caption || "").includes("\n");

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        className="relative h-[100dvh] w-full max-w-[480px] overflow-y-auto bg-background pb-24"
      >
        {/* Back button — top left, ABOVE the media per sketch */}
        <div className="sticky top-0 z-40 flex items-center justify-between bg-background/85 px-3 py-2.5 backdrop-blur-xl">
          <button
            onClick={onClose}
            aria-label="Back to feed"
            className="grid h-10 w-10 place-items-center rounded-full bg-surface-elevated shadow-card"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          {user?.id === post.creator.id ? (
            POST_MENU && (
              <button
                type="button"
                onClick={() =>
                  openPostOptions(
                    {
                      ...targetFromFeed(post),
                      likes: Math.max(
                        0,
                        post.likes + (liked ? 1 : 0) - (likedPostIds.has(post.id) ? 1 : 0),
                      ),
                    },
                    "sheet",
                  )
                }
                aria-label={tp("options.a11y")}
                className="grid h-12 w-12 place-items-center rounded-full bg-surface-elevated text-muted-foreground shadow-card"
              >
                <MoreHorizontal className="h-5 w-5" />
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() =>
                setReporting([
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
                ])
              }
              aria-label="Report"
              className="grid h-12 w-12 place-items-center rounded-full bg-surface-elevated text-muted-foreground shadow-card"
            >
              <Flag className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* MEDIA */}
        <div
          className={
            FEED_FRAMES
              ? "mx-3 flex justify-center"
              : "relative mx-3 overflow-hidden rounded-2xl bg-black"
          }
        >
          <div
            className={
              FEED_FRAMES
                ? "relative overflow-hidden rounded-2xl bg-black"
                : "relative aspect-[4/5] w-full"
            }
            style={
              FEED_FRAMES
                ? {
                    aspectRatio: `${frame.ratio}`,
                    width: `min(100%, calc(${DETAIL_MAX_HEIGHT_DVH}dvh * ${Number(frame.ratio.toFixed(4))}))`,
                  }
                : undefined
            }
            onKeyDown={hasSlides ? onSlideKey : undefined}
          >
            {isMotion && trailer ? (
              <video
                ref={videoRef}
                src={trailer}
                poster={post.cover_url}
                autoPlay
                muted
                loop
                playsInline
                // Native controls (reels-rename 4): Home videos can be long-form now, so the sheet is
                // where a viewer seeks, pauses and turns the sound on. No download, speed or cast.
                controls
                preload="metadata"
                disablePictureInPicture
                disableRemotePlayback
                controlsList="nodownload noplaybackrate noremoteplayback"
                className="h-full w-full object-contain"
                onLoadedMetadata={(e) =>
                  noteSize(e.currentTarget.videoWidth, e.currentTarget.videoHeight)
                }
                onContextMenu={(e) => e.preventDefault()}
              />
            ) : hasSlides ? (
              <>
                <div
                  className="flex h-full w-full transition-transform duration-300"
                  style={{ transform: `translateX(-${slideIdx * 100}%)` }}
                  onTouchStart={(e) => ((e.currentTarget as any)._x = e.touches[0].clientX)}
                  onTouchEnd={(e) => {
                    const start = (e.currentTarget as any)._x ?? 0;
                    const dx = e.changedTouches[0].clientX - start;
                    if (dx < -30) goSlide(slideIdx + 1);
                    else if (dx > 30) goSlide(slideIdx - 1);
                  }}
                >
                  {slides.map((src, i) => (
                    <div key={i} className="relative h-full w-full shrink-0 overflow-hidden">
                      {filled(slideRatios[i]) && <PhotoMatte />}
                      <img
                        src={src}
                        alt={`${title} ${i + 1}`}
                        draggable={false}
                        onLoad={(e) =>
                          noteSlide(i, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                        }
                        className="relative h-full w-full object-contain"
                      />
                    </div>
                  ))}
                </div>
                <CarouselCounter index={slideIdx} count={slides.length} />
                <button
                  type="button"
                  data-slide-nav="prev"
                  aria-label={tp("carousel.prev.a11y")}
                  aria-disabled={slideIdx === 0 || undefined}
                  onClick={() => goSlide(slideIdx - 1)}
                  className={`${SLIDE_NAV} focus-visible:left-2 pointer-fine:left-2`}
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden />
                </button>
                <button
                  type="button"
                  data-slide-nav="next"
                  aria-label={tp("carousel.next.a11y")}
                  aria-disabled={slideIdx === slides.length - 1 || undefined}
                  onClick={() => goSlide(slideIdx + 1)}
                  className={`${SLIDE_NAV} focus-visible:right-2 pointer-fine:right-2`}
                >
                  <ChevronRight className="h-5 w-5" aria-hidden />
                </button>
              </>
            ) : (
              <>
                {post.cover_url && filled(mediaSize ? mediaSize.w / mediaSize.h : undefined) && (
                  <PhotoMatte />
                )}
                <img
                  src={post.cover_url}
                  alt={title}
                  draggable={false}
                  onLoad={(e) =>
                    noteSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                  }
                  className="relative h-full w-full object-contain"
                />
              </>
            )}

          </div>
        </div>
        {hasSlides && <CarouselDots index={slideIdx} count={slides.length} />}

        {/* Action row: like/comment/share bottom-left, save bottom-right */}
        <div className="mt-3 flex items-center justify-between px-4">
          <div className="flex items-center gap-1">
            <button
              onClick={() => requireAuth(() => { if (!liked) noteAttention(post, SIGNAL.like); likeMut.mutate(); })}
              aria-label="Like"
              className="flex items-center gap-1.5 rounded-full px-2.5 py-2 text-sm font-semibold"
            >
              <Heart className={`h-6 w-6 transition-transform ${liked ? "fill-primary text-primary scale-110" : ""}`} />
              <span className="text-xs">{formatCount(Math.max(0, post.likes + (liked ? 1 : 0) - (likedPostIds.has(post.id) ? 1 : 0)))}</span>

            </button>
            <button
              onClick={() => requireAuth(() => setCommentsOpen(true))}
              aria-label="Comments"
              className="flex items-center gap-1.5 rounded-full px-2.5 py-2 text-sm font-semibold"
            >
              <MessageCircle className="h-6 w-6" />
              <span className="text-xs">{formatCount(post.comments)}</span>
            </button>
            <button onClick={onShare} aria-label="Share" className="grid h-10 w-10 place-items-center rounded-full">
              <KiteShareIcon className="h-6 w-6" />
            </button>
          </div>
          <button
            onClick={() => requireAuth(() => { if (!saved) noteAttention(post, SIGNAL.save); saveMut.mutate(); })}
            aria-label={saved ? "Unsave" : "Save"}
            className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold shadow-card ${
              saved ? "bg-surface-elevated text-foreground" : "bg-primary text-primary-foreground"
            }`}
          >
            <Bookmark className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
            {saved ? "Saved" : "Save"}
          </button>
        </div>

        {/* Profile row */}
        <div className="mt-4 flex items-center gap-3 px-4">
          {post.creator.avatar_url ? (
            <img src={post.creator.avatar_url} alt={`${post.creator.display_name} avatar`}
              className="h-11 w-11 rounded-full object-cover ring-1 ring-border" />
          ) : (
            <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-elevated text-sm font-bold">
              {post.creator.display_name.charAt(0)}
            </span>
          )}
          <button
            type="button"
            onClick={() => { onClose(); navigate({ to: "/c/$handle", params: { handle: post.creator.handle } }); }}
            className="min-w-0 flex-1 text-left"
          >
            <p className="flex items-center gap-1 truncate text-sm font-semibold">
              {post.creator.display_name}
              {post.creator.verified && <VerifiedBadge className="h-3.5 w-3.5" />}
            </p>
            <p className="truncate text-xs text-muted-foreground">@{post.creator.handle}</p>
          </button>
        </div>

        {/* Title + one-line description w/ dropdown expand */}
        <div className="mt-3 space-y-2 px-4">
          <h2 className="font-display text-lg font-bold leading-tight">{title}</h2>
          {/* The post's age, and "Edited" after an Edit caption (migration 0025). */}
          {MEDIA_SHAPE_ENABLED && (
            <p className="text-xs text-muted-foreground">
              {timeAgo(post.created_at)}
              {captionEdited(post) && ` · ${tp("caption.edited")}`}
            </p>
          )}
          {post.caption && (
            <div>
              <div className="flex items-start gap-1">
                <p className={`flex-1 whitespace-pre-wrap text-sm text-muted-foreground ${expandCaption ? "" : "line-clamp-1"}`}>
                  {expandCaption ? post.caption : captionShort}
                </p>
                {captionIsLong && (
                  <button
                    onClick={() => setExpandCaption((v) => !v)}
                    aria-label={expandCaption ? "Collapse description" : "Expand description"}
                    className="shrink-0 grid h-6 w-6 place-items-center rounded-full bg-surface-elevated"
                  >
                    <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expandCaption ? "rotate-180" : ""}`} />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Follow / Visit profile */}
          <div className="pt-1">
            {following ? (
              <button
                onClick={() => { onClose(); navigate({ to: "/c/$handle", params: { handle: post.creator.handle } }); }}
                className="w-full rounded-full bg-surface-elevated py-2.5 text-sm font-semibold"
              >
                Visit profile
              </button>
            ) : (
              <button
                onClick={() => requireAuth(() => { noteAttention(post, SIGNAL.follow); followMut.mutate(); })}
                className="w-full rounded-full bg-primary py-2.5 text-sm font-semibold text-primary-foreground"
              >
                Follow
              </button>
            )}
          </div>

          {isVideo && (
            <button
              onClick={() => requireAuth(() => { noteAttention(post, SIGNAL.follow); subMut.mutate(); })}
              className="mt-1 w-full rounded-full border border-border bg-transparent py-2 text-xs font-semibold text-muted-foreground"
            >
              Subscribe for full video access
            </button>
          )}

          <DetailPaidRow
            label={labelOf(post)}
            creatorHandle={post.creator.handle}
            postId={post.id}
            postName={title || `Post by @${post.creator.handle}`}
          />
        </div>

        {/* Explore more */}
        <ExploreMore current={post} />

        {/* Comments drawer */}
        {commentsOpen && (
          <div className="fixed inset-0 z-[80] flex items-end bg-black/70" onClick={() => setCommentsOpen(false)}>
            <div onClick={(e) => e.stopPropagation()} className="relative max-h-[75dvh] w-full max-w-[480px] overflow-y-auto rounded-t-3xl bg-popover p-4 pb-24 shadow-glow">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-display text-base font-bold">Comments</h3>
                <button onClick={() => setCommentsOpen(false)} className="text-xs text-muted-foreground">Close</button>
              </div>
              {commentsQ.isLoading && <p className="py-6 text-center text-xs text-muted-foreground">Loading…</p>}
              <ul className="space-y-4">
                {topLevel.map((c) => {
                  const replies = repliesByParent.get(c.id) ?? [];
                  const isExpanded = expandedReplies[c.id];
                  const firstReply = replies[0];
                  const extraReplies = replies.length > 1 ? replies.length - 1 : 0;
                  return (
                    <li key={c.id} className="space-y-2">
                      <CommentRow
                        c={c}
                        onReport={reportComment(c)}
                        onLike={() => {
                          if (!user) { toast("Sign in to like"); navigate({ to: "/auth" }); return; }
                          commentLikeMut.mutate(c.id);
                        }}
                        onReply={() => {
                          if (!user) { toast("Sign in to reply"); navigate({ to: "/auth" }); return; }
                          setReplyTo({ id: c.id, name: c.user.display_name });
                        }}
                      />
                      {replies.length > 0 && (
                        <div className="ml-10 space-y-2 border-l border-border pl-3">
                          {firstReply && (
                            <CommentRow
                              c={firstReply}
                              compact
                              onReport={reportComment(firstReply)}
                              onLike={() => {
                                if (!user) { toast("Sign in to like"); navigate({ to: "/auth" }); return; }
                                commentLikeMut.mutate(firstReply.id);
                              }}
                              onReply={() => {
                                if (!user) { toast("Sign in to reply"); navigate({ to: "/auth" }); return; }
                                setReplyTo({ id: c.id, name: firstReply.user.display_name });
                              }}
                            />
                          )}
                          {extraReplies > 0 && !isExpanded && (
                            <button
                              onClick={() => setExpandedReplies((s) => ({ ...s, [c.id]: true }))}
                              className="text-[11px] font-semibold text-muted-foreground"
                            >
                              View {extraReplies} more {extraReplies === 1 ? "reply" : "replies"}
                            </button>
                          )}
                          {isExpanded && replies.slice(1).map((r) => (
                            <CommentRow
                              key={r.id}
                              c={r}
                              compact
                              onReport={reportComment(r)}
                              onLike={() => {
                                if (!user) { toast("Sign in to like"); navigate({ to: "/auth" }); return; }
                                commentLikeMut.mutate(r.id);
                              }}
                              onReply={() => {
                                if (!user) { toast("Sign in to reply"); navigate({ to: "/auth" }); return; }
                                setReplyTo({ id: c.id, name: r.user.display_name });
                              }}
                            />
                          ))}
                          {isExpanded && extraReplies > 0 && (
                            <button
                              onClick={() => setExpandedReplies((s) => ({ ...s, [c.id]: false }))}
                              className="text-[11px] font-semibold text-muted-foreground"
                            >
                              Hide replies
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
                {topLevel.length === 0 && !commentsQ.isLoading && (
                  <li className="py-6 text-center text-xs text-muted-foreground">Be the first to comment.</li>
                )}
              </ul>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!user) { toast("Sign in to comment"); navigate({ to: "/auth" }); return; }
                  if (!commentText.trim()) return;
                  noteAttention(post, SIGNAL.comment);
                  commentMut.mutate({ body: commentText.trim(), parent_id: replyTo?.id ?? null });
                }}
                className="fixed inset-x-0 bottom-0 mx-auto max-w-[480px] border-t border-border bg-popover p-3"
              >
                {replyTo && (
                  <div className="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Replying to <span className="font-semibold text-foreground">{replyTo.name}</span></span>
                    <button type="button" onClick={() => setReplyTo(null)} className="font-semibold">Cancel</button>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <input
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    maxLength={MAX_COMMENT_LENGTH}
                    placeholder={replyTo ? `Reply to ${replyTo.name}…` : "Add a comment…"}
                    className="flex-1 rounded-full bg-surface-elevated px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"
                  />
                  <button
                    type="submit"
                    disabled={commentMut.isPending || !commentText.trim()}
                    className="grid h-10 w-10 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
      {reporting && <ReportSheet subjects={reporting} onClose={() => setReporting(null)} />}
    </div>
  );
}

/** "More like this": the viewer's ranked feed, re-sorted by closeness to this post. */
function ExploreMore({ current }: { current: FeedPost }) {
  const { data = [] } = useQuery(exploreQuery);
  const more = data
    .filter((p) => p.id !== current.id)
    .map((p, rank) => ({ p, rank, s: similarity(current, p) }))
    .sort((a, b) => b.s - a.s || a.rank - b.rank)
    .slice(0, 8)
    .map((x) => x.p);
  if (more.length === 0) return null;
  return (
    <div className="mt-6 px-4">
      <h3 className="mb-3 font-display text-base font-bold">More like this</h3>
      <div className="grid grid-cols-2 gap-3">
        {more.map((p) => <ContentCard key={p.id} post={p} />)}
      </div>
    </div>
  );
}

function CommentRow({
  c,
  onLike,
  onReply,
  onReport,
  compact,
}: {
  c: FeedComment;
  onLike: () => void;
  onReply: () => void;
  onReport?: () => void;
  compact?: boolean;
}) {
  const avatarSize = compact ? "h-7 w-7" : "h-8 w-8";
  return (
    <div className="flex items-start gap-2">
      {c.user.avatar_url ? (
        <img src={c.user.avatar_url} alt="" className={`${avatarSize} rounded-full object-cover`} />
      ) : (
        <span className={`grid ${avatarSize} place-items-center rounded-full bg-surface-elevated text-[11px] font-bold`}>
          {c.user.display_name.charAt(0)}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 text-xs font-semibold">
          <span className="truncate">{c.user.display_name}</span>
          {c.user.verified && <VerifiedBadge className="h-3 w-3" />}
        </p>
        <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>
        <div className="mt-1 flex items-center gap-4">
          <button
            onClick={onReply}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground"
          >
            <Reply className="h-3 w-3" /> Reply
          </button>
          {onReport && (
            <button onClick={onReport} className="text-[11px] font-semibold text-muted-foreground">
              Report
            </button>
          )}
        </div>
      </div>
      <button
        onClick={onLike}
        aria-label={c.liked_by_me ? "Unlike" : "Like"}
        className="ml-auto flex flex-col items-center gap-0.5 pt-0.5 text-[10px] text-muted-foreground"
      >
        <Heart className={`h-4 w-4 ${c.liked_by_me ? "fill-primary text-primary" : ""}`} />
        {c.like_count > 0 && <span>{c.like_count}</span>}
      </button>
    </div>
  );
}

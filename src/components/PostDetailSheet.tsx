import { Heart, MessageCircle, Share2, UserPlus, BadgeCheck, Eye, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { formatCount } from "@/lib/creator-data";
import { toggleLike, toggleSubscribe, getPostMedia, type FeedPost } from "@/lib/posts.functions";

export function PostDetailSheet({ post, onClose }: { post: FeedPost; onClose: () => void }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { likedPostIds, subscribedCreatorIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const [liked, setLiked] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => { setLiked(likedPostIds.has(post.id)); }, [likedPostIds, post.id]);
  useEffect(() => { setSubscribed(subscribedCreatorIds.has(post.creator.id)); }, [subscribedCreatorIds, post.creator.id]);

  const likeFn = useServerFn(toggleLike);
  const subFn = useServerFn(toggleSubscribe);

  const likeMut = useMutation({
    mutationFn: () => likeFn({ data: { post_id: post.id } }),
    onMutate: () => setLiked((v) => !v),
    onError: () => { setLiked((v) => !v); toast.error("Could not save"); },
    onSettled: () => invalidate(),
  });
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onMutate: () => setSubscribed((v) => !v),
    onError: () => { setSubscribed((v) => !v); toast.error("Could not subscribe"); },
    onSettled: () => invalidate(),
  });

  const requireAuth = (cb: () => void) => {
    if (!user) { toast("Sign in to continue"); navigate({ to: "/auth" }); return; }
    cb();
  };

  const onShare = async () => {
    const url = typeof window !== "undefined" ? window.location.origin + "/?p=" + post.id : "";
    try {
      if (navigator.share) await navigator.share({ title: post.title, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch {}
  };

  const isVideo = post.type === "Video";
  const isMotion = isVideo || post.type === "Reel";
  const isMusic = (post.industry ?? "").toLowerCase().includes("music") || post.category === "Music";
  const mediaFn = useServerFn(getPostMedia);
  const { data: mediaData } = useQuery({
    queryKey: ["post-media", post.id, user?.id ?? "anon"],
    queryFn: () => mediaFn({ data: { post_id: post.id } }),
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
  });
  // Trailer is a public teaser; full media only shows when entitled (owner or subscriber).
  const trailer = mediaData?.media_url ?? post.trailer_url ?? undefined;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
        className="relative max-h-[92vh] w-full max-w-[480px] overflow-y-auto rounded-t-3xl bg-popover pb-8 shadow-glow"
      >
        <button
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 z-30 grid h-9 w-9 place-items-center rounded-full bg-black/50 text-white backdrop-blur-md"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative aspect-[3/4] w-full overflow-hidden rounded-t-3xl bg-black">
          {isMotion && trailer ? (
            <video
              ref={videoRef}
              src={trailer}
              poster={post.cover_url}
              autoPlay
              muted
              loop
              playsInline
              controls
              preload="auto"
              disablePictureInPicture
              disableRemotePlayback
              controlsList="nodownload noplaybackrate noremoteplayback"
              className="h-full w-full object-cover"
              onLoadedMetadata={(e) => { e.currentTarget.play().catch(() => {}); }}
              onCanPlay={(e) => { e.currentTarget.play().catch(() => {}); }}
              onContextMenu={(e) => e.preventDefault()}
            />
          ) : (
            <img
              src={post.cover_url}
              alt={post.title}
              draggable={false}
              className="h-full w-full object-cover"
              onContextMenu={(e) => e.preventDefault()}
            />
          )}


          {/* Subscribe lives bottom-right on detail for videos */}
          {isVideo && (
            <button
              onClick={() => requireAuth(() => subMut.mutate())}
              className={`absolute bottom-3 right-3 z-20 flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-semibold shadow-card ${
                subscribed ? "bg-white/20 text-white backdrop-blur-md" : "bg-primary text-primary-foreground"
              }`}
            >
              <UserPlus className="h-3.5 w-3.5" />
              {subscribed ? "Subscribed" : "Subscribe"}
            </button>
          )}
        </div>

        <div className="space-y-3 p-5">
          <div className="flex items-center gap-3">
            {post.creator.avatar_url && (
              <img src={post.creator.avatar_url} alt="" className="h-10 w-10 rounded-full object-cover ring-1 ring-border" />
            )}
            <button
              type="button"
              onClick={() => { onClose(); navigate({ to: "/c/$handle", params: { handle: post.creator.handle } }); }}
              className="min-w-0 flex-1 text-left"
            >
              <p className="flex items-center gap-1 truncate text-sm font-semibold">
                {post.creator.display_name}
                {post.creator.verified && <BadgeCheck className="h-3.5 w-3.5 text-primary" />}
              </p>
              <p className="truncate text-xs text-muted-foreground">@{post.creator.handle}</p>
            </button>
            {isVideo && (
              <span className="flex items-center gap-1 text-xs font-semibold text-muted-foreground">
                <Eye className="h-3.5 w-3.5" /> {formatCount(post.views)}
                {isMusic && <span className="text-[10px]">views</span>}
              </span>
            )}
          </div>

          <h2 className="font-display text-lg font-bold leading-tight">{post.title}</h2>
          {post.caption && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{post.caption}</p>}

          {post.collab_brand && (
            <span className="inline-flex rounded-full bg-[oklch(0.55_0.22_295)]/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[oklch(0.55_0.22_295)]">
              Collab · {post.collab_brand}
            </span>
          )}

          <div className="flex items-center gap-2 pt-2">
            <button
              onClick={() => requireAuth(() => likeMut.mutate())}
              className={`flex items-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-xs font-semibold ${liked ? "text-primary" : "text-foreground"}`}
            >
              <Heart className={`h-4 w-4 ${liked ? "fill-primary text-primary" : ""}`} />
              {formatCount(post.likes + (liked ? 1 : 0))}
            </button>
            <button
              onClick={() => requireAuth(() => toast("Comments coming soon"))}
              className="flex items-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-xs font-semibold"
            >
              <MessageCircle className="h-4 w-4" />
              {formatCount(post.comments)}
            </button>
            <button
              onClick={onShare}
              aria-label="Share"
              className="ml-auto grid h-9 w-9 place-items-center rounded-full bg-surface-elevated"
            >
              <Share2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { Heart, MessageCircle, MoreHorizontal, Play, Share2, UserPlus, BadgeCheck, Eye, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import { useSession } from "@/hooks/use-session";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { formatCount } from "@/lib/creator-data";
import { toggleLike, toggleSubscribe, type FeedPost } from "@/lib/posts.functions";
import { supabase } from "@/integrations/supabase/client";

export function ContentCard({ post }: { post: FeedPost }) {
  const { likedPostIds, subscribedCreatorIds } = useMyInteractions();
  const invalidateInteractions = useInvalidateMyInteractions();
  const [liked, setLiked] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [progress, setProgress] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewedRef = useRef(false);
  const { user } = useSession();
  const navigate = useNavigate();

  // Sync server-persisted state into local toggle state so the button
  // stays marked as "liked"/"subscribed" across reloads and sessions.
  useEffect(() => { setLiked(likedPostIds.has(post.id)); }, [likedPostIds, post.id]);
  useEffect(() => { setSubscribed(subscribedCreatorIds.has(post.creator.id)); }, [subscribedCreatorIds, post.creator.id]);

  const likeFn = useServerFn(toggleLike);
  const subFn = useServerFn(toggleSubscribe);

  const likeMut = useMutation({
    mutationFn: () => likeFn({ data: { post_id: post.id } }),
    onMutate: () => setLiked((v) => !v),
    onError: () => { setLiked((v) => !v); toast.error("Could not save"); },
    onSettled: () => invalidateInteractions(),
  });
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onMutate: () => setSubscribed((v) => !v),
    onError: () => { setSubscribed((v) => !v); toast.error("Could not subscribe"); },
    onSettled: () => invalidateInteractions(),
  });


  const requireAuth = (cb: () => void) => {
    if (!user) {
      toast("Sign in to continue");
      navigate({ to: "/auth" });
      return;
    }
    cb();
  };

  const onShare = async () => {
    const url = typeof window !== "undefined" ? window.location.origin + "/?p=" + post.id : "";
    try {
      if (navigator.share) await navigator.share({ title: post.title, url });
      else { await navigator.clipboard.writeText(url); toast.success("Link copied"); }
    } catch {}
  };

  // Count one view per session once playback starts.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => {
      if (v.duration > 0) setProgress((v.currentTime / v.duration) * 100);
      if (!viewedRef.current && v.currentTime > 1.5) {
        viewedRef.current = true;
        supabase.rpc("increment_post_views", { _post_id: post.id }).then(() => {});
      }
    };
    v.addEventListener("timeupdate", onTime);
    return () => v.removeEventListener("timeupdate", onTime);
  }, [post.id]);

  const isVideo = post.type === "Video";
  const isMusic = (post.industry ?? "").toLowerCase().includes("music") || post.category === "Music";
  const trailer = post.trailer_url ?? post.media_url ?? undefined;

  return (
    <article
      className="group relative overflow-hidden rounded-2xl bg-surface shadow-card select-none"
      onMouseEnter={() => videoRef.current?.play().catch(() => {})}
      onMouseLeave={() => videoRef.current?.pause()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden">
        <img
          src={post.cover_url}
          alt={post.title}
          loading="lazy"
          className="pointer-events-none h-full w-full object-cover"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
        />
        {trailer && (post.type === "Reel" || post.type === "Video") && (
          <video
            ref={videoRef}
            src={trailer}
            muted
            loop
            playsInline
            preload="none"
            disablePictureInPicture
            disableRemotePlayback
            className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-300 group-hover:opacity-100"
            controlsList="nodownload noplaybackrate noremoteplayback"
            onContextMenu={(e) => e.preventDefault()}
          />
        )}

        {/* brand-orange playback progress bar */}
        {(post.type === "Reel" || post.type === "Video") && (
          <div className="absolute bottom-0 left-0 right-0 z-20 h-[2px] bg-white/15">
            <div
              className="h-full bg-[oklch(0.72_0.18_55)] shadow-[0_0_8px_oklch(0.72_0.18_55)] transition-[width] duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}

        {/* anti-screenshot/download veil */}
        <div className="pointer-events-none absolute inset-0 z-10 select-none" />

        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          {post.type !== "Photo" && (
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-semibold text-primary-foreground">{post.type}</span>
          )}
          {post.is_hd && (
            <span className="flex items-center gap-0.5 rounded-full bg-black/55 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[oklch(0.85_0.18_85)] backdrop-blur-md">
              <Sparkles className="h-2.5 w-2.5" /> 4K
            </span>
          )}
          {post.industry && (
            <span className="rounded-full bg-white/15 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white backdrop-blur-md">
              {post.industry}
            </span>
          )}
        </div>

        {post.collab_brand && (
          <span className="absolute right-10 top-2.5 rounded-full bg-[oklch(0.55_0.22_295)]/90 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white">
            Collab · {post.collab_brand}
          </span>
        )}
        <button
          type="button"
          aria-label="More"
          className="absolute right-2.5 top-2.5 z-20 grid h-7 w-7 place-items-center rounded-full bg-black/40 text-white backdrop-blur-md"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {trailer && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center opacity-80 transition-opacity group-hover:opacity-0">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 backdrop-blur-md">
              <Play className="h-5 w-5 translate-x-0.5 fill-white text-white" />
            </span>
          </span>
        )}

        <div className="absolute inset-x-0 bottom-0 z-20 bg-fade-bottom p-2.5 pb-3 pt-12">
          <h3 className="line-clamp-1 text-sm font-semibold text-white drop-shadow">{post.title}</h3>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {post.creator.avatar_url && (
                <img src={post.creator.avatar_url} alt="" className="h-6 w-6 rounded-full object-cover ring-1 ring-white/30" />
              )}
              <p className="flex items-center gap-1 truncate text-[11px] font-medium text-white">
                {post.creator.display_name}
                {post.creator.verified && <BadgeCheck className="h-3 w-3 text-primary" />}
              </p>
            </div>
            {isVideo && (
              <span className="flex items-center gap-0.5 text-[10px] font-semibold text-white/90">
                <Eye className="h-3 w-3" /> {formatCount(post.views)}
                {isMusic && <span className="ml-0.5 text-[9px] text-white/70">views</span>}
              </span>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between gap-1.5">
            {isVideo ? (
              <button
                onClick={() => requireAuth(() => subMut.mutate())}
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-semibold ${subscribed ? "bg-white/20 text-white" : "bg-primary text-primary-foreground"}`}
              >
                <UserPlus className="h-3 w-3" />
                {subscribed ? "Subscribed" : "Subscribe"}
              </button>
            ) : (
              <ActionBtn icon={Heart} active={liked} count={post.likes + (liked ? 1 : 0)} onClick={() => requireAuth(() => likeMut.mutate())} />
            )}

            <div className="flex items-center gap-1">
              {isVideo && (
                <ActionBtn icon={Heart} active={liked} count={post.likes + (liked ? 1 : 0)} onClick={() => requireAuth(() => likeMut.mutate())} compact />
              )}
              <ActionBtn icon={MessageCircle} count={post.comments} onClick={() => requireAuth(() => toast("Comments coming soon"))} compact />
              <button onClick={onShare} aria-label="Share" className="grid h-7 w-7 place-items-center rounded-full bg-white/10 text-white backdrop-blur-md">
                <Share2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

function ActionBtn({
  icon: Icon, count, active, onClick, compact,
}: { icon: typeof Heart; count: number; active?: boolean; onClick: () => void; compact?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-md ${active ? "text-primary" : ""}`}
    >
      <Icon className={`h-3.5 w-3.5 ${active ? "fill-primary text-primary" : ""}`} />
      {!compact || count > 0 ? <span>{formatCount(count)}</span> : null}
    </button>
  );
}

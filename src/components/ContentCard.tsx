import { Play, Film } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type FeedPost } from "@/lib/posts.functions";
import { supabase } from "@/integrations/supabase/client";
import { PostDetailSheet } from "./PostDetailSheet";

export function ContentCard({ post }: { post: FeedPost }) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [coverFailed, setCoverFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewedRef = useRef(false);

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

  const trailer = post.trailer_url ?? post.media_url ?? undefined;
  const isMotion = post.type === "Reel" || post.type === "Video";
  // If the "cover" is actually the video file (legacy posts), or the image failed, use video as the still.
  const coverIsVideo = !!post.cover_url && /\.(mov|mp4|webm|m4v)(\?|$)/i.test(post.cover_url);
  const showVideoAsCover = isMotion && (coverIsVideo || coverFailed);

  return (
    <>
      <article
        className="group relative cursor-pointer overflow-hidden rounded-2xl bg-surface shadow-card select-none"
        onClick={() => setOpen(true)}
        onMouseEnter={() => videoRef.current?.play().catch(() => {})}
        onMouseLeave={() => videoRef.current?.pause()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-gradient-to-br from-surface-elevated to-surface">
          {!showVideoAsCover && post.cover_url && (
            <img
              src={post.cover_url}
              alt={post.title}
              loading="lazy"
              onError={() => setCoverFailed(true)}
              className="pointer-events-none h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
            />
          )}
          {showVideoAsCover && trailer && (
            <video
              src={trailer}
              muted
              loop
              playsInline
              preload="metadata"
              className="pointer-events-none h-full w-full object-cover"
              onContextMenu={(e) => e.preventDefault()}
            />
          )}
          {trailer && isMotion && !showVideoAsCover && (
            <video
              ref={videoRef}
              src={trailer}
              poster={post.cover_url}
              muted
              loop
              playsInline
              preload="metadata"
              disablePictureInPicture
              disableRemotePlayback
              className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-300 group-hover:opacity-100"
              controlsList="nodownload noplaybackrate noremoteplayback"
              onContextMenu={(e) => e.preventDefault()}
            />
          )}

          {isMotion && (
            <div className="absolute bottom-0 left-0 right-0 z-20 h-[2px] bg-white/15">
              <div
                className="h-full bg-[oklch(0.72_0.18_55)] shadow-[0_0_8px_oklch(0.72_0.18_55)] transition-[width] duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}


          {trailer && (
            <span className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100">
              <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 backdrop-blur-md">
                <Play className="h-5 w-5 translate-x-0.5 fill-white text-white" />
              </span>
            </span>
          )}

          <div className="pointer-events-none absolute inset-0 z-[1] select-none" />
        </div>
      </article>

      {open && <PostDetailSheet post={post} onClose={() => setOpen(false)} />}
    </>
  );
}

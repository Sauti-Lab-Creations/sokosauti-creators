import { Heart, MoreHorizontal, Play } from "lucide-react";
import { useRef, useState } from "react";
import { formatCount, type CreatorPost } from "@/lib/creator-data";

export function ContentCard({ post }: { post: CreatorPost }) {
  const [liked, setLiked] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const hasVideo = !!post.video;

  return (
    <article
      className="group relative overflow-hidden rounded-2xl bg-surface shadow-card"
      onMouseEnter={() => videoRef.current?.play().catch(() => {})}
      onMouseLeave={() => videoRef.current?.pause()}
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden">
        <img
          src={post.image}
          alt={post.title}
          loading="lazy"
          className="h-full w-full object-cover"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
        />
        {hasVideo && (
          <video
            ref={videoRef}
            src={post.video}
            muted
            loop
            playsInline
            preload="none"
            className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-300 group-hover:opacity-100"
            controlsList="nodownload"
            onContextMenu={(e) => e.preventDefault()}
          />
        )}

        {/* Top badges */}
        {post.type !== "Photo" && (
          <span className="absolute left-3 top-3 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
            {post.type}
          </span>
        )}
        {post.collabBrand && (
          <span className="absolute right-12 top-3 rounded-full bg-[oklch(0.55_0.22_295)]/90 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-white">
            Collab · {post.collabBrand}
          </span>
        )}
        <button
          type="button"
          aria-label="More"
          className="absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full bg-black/40 text-white backdrop-blur-md"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>

        {hasVideo && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center opacity-80 transition-opacity group-hover:opacity-0">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 backdrop-blur-md">
              <Play className="h-5 w-5 translate-x-0.5 fill-white text-white" />
            </span>
          </span>
        )}

        {/* Bottom fade + content */}
        <div className="absolute inset-x-0 bottom-0 bg-fade-bottom p-3 pt-12">
          <h3 className="line-clamp-1 text-sm font-semibold text-white drop-shadow">{post.title}</h3>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div className="flex items-center gap-2">
              <img
                src={post.creator.avatar}
                alt=""
                className="h-7 w-7 rounded-full object-cover ring-1 ring-white/30"
              />
              <div className="leading-tight">
                <p className="text-[11px] font-medium text-white">{post.creator.name}</p>
                <p className="text-[10px] text-white/60">{post.creator.location}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLiked((v) => !v)}
              className="flex items-center gap-1 text-white"
              aria-label="Like"
            >
              <Heart
                className={`h-4 w-4 transition ${liked ? "fill-primary text-primary" : "text-white"}`}
              />
              <span className="text-[11px] font-medium">
                {formatCount(post.likes + (liked ? 1 : 0))}
              </span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

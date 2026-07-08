import { Volume2, VolumeX, Layers } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type FeedPost } from "@/lib/posts.functions";
import { supabase } from "@/integrations/supabase/client";
import { useInView } from "@/hooks/use-in-view";
import { Skeleton } from "@/components/ui/skeleton";
import { PostDetailSheet } from "./PostDetailSheet";
import { AdaptiveVideo } from "./AdaptiveVideo";

/**
 * Try to ask Supabase Storage to return a width-optimized variant.
 * Works for public/signed object URLs that go through `/object/`.
 * Falls back to the original URL when it's not a recognizable Supabase URL.
 */
function thumb(url: string | null | undefined, width: number): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if (u.pathname.includes("/storage/v1/object/")) {
      u.pathname = u.pathname.replace("/object/", "/render/image/");
      u.searchParams.set("width", String(width));
      u.searchParams.set("resize", "cover");
      u.searchParams.set("quality", "70");
      return u.toString();
    }
  } catch {
    /* not a URL — return as-is */
  }
  return url;
}

function fmtTime(s: number) {
  if (!isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60).toString().padStart(2, "0");
  return `${m}:${r}`;
}

export function ContentCard({ post, onRatio }: { post: FeedPost; onRatio?: (postId: string, ratio: number) => void }) {
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [coverFailed, setCoverFailed] = useState(false);
  const [coverLoaded, setCoverLoaded] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [mediaRatio, setMediaRatio] = useState<number | null>(null);
  const [coverClamped, setCoverClamped] = useState(false);
  const [videoClamped, setVideoClamped] = useState(false);
  const [slideClamped, setSlideClamped] = useState<Record<number, boolean>>({});
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewedRef = useRef(false);
  const { ref: cardRef, inView } = useInView<HTMLElement>("500px");
  // Pinterest-style clamp: never taller than 1.3x width, never wider than 1.5x
  // height. Media outside this range would be cropped by object-cover, so we
  // render those with object-contain + a blurred duplicate backdrop
  // (Spotify/Apple Music album-art style) — nothing is cut off, nothing is
  // dead space.
  const MIN_RATIO = 1 / 1.3;
  const MAX_RATIO = 1.5;
  const MAX_CARD_PX = 400;
  const EPS = 0.01;
  const isClampedRatio = (r: number) =>
    isFinite(r) && r > 0 && (r < MIN_RATIO - EPS || r > MAX_RATIO + EPS);
  const reportRatio = (r: number) => {
    if (!isFinite(r) || r <= 0) return;
    const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, r));
    setMediaRatio(clamped);
    onRatio?.(post.id, clamped);
  };
  const handleImgRatio = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth && img.naturalHeight) {
      const raw = img.naturalWidth / img.naturalHeight;
      reportRatio(raw);
      setCoverClamped(isClampedRatio(raw));
    }
  };
  const handleVideoRatio = () => {
    const v = videoRef.current;
    if (v && v.videoWidth && v.videoHeight) {
      const raw = v.videoWidth / v.videoHeight;
      reportRatio(raw);
      setVideoClamped(isClampedRatio(raw));
    }
  };
  const handleSlideRatio = (idx: number) => (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (!img.naturalWidth || !img.naturalHeight) return;
    const raw = img.naturalWidth / img.naturalHeight;
    if (idx === 0) reportRatio(raw);
    const clamped = isClampedRatio(raw);
    setSlideClamped((s) => (s[idx] === clamped ? s : { ...s, [idx]: clamped }));
  };


  const isReel = post.type === "Reel";
  const isVideo = post.type === "Video";
  const hasSlides = post.type === "Photo" && post.slides && post.slides.length > 1;
  const allSlides = hasSlides ? post.slides : [];

  // Responsive thumbnail sized to a 2-column grid card on phones (~220px).
  const coverThumb = thumb(post.cover_url, 480);
  const coverSrcSet = post.cover_url
    ? `${thumb(post.cover_url, 320)} 320w, ${thumb(post.cover_url, 480)} 480w, ${thumb(post.cover_url, 720)} 720w`
    : undefined;
  const coverSizes = "(max-width: 640px) 50vw, 240px";

  // Reel autoplay (muted) on mount, with countdown of remaining time.
  useEffect(() => {
    if (!isReel || !inView) return;
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    v.play().catch(() => {});
    const onTime = () => {
      const left = (v.duration || 0) - v.currentTime;
      setRemaining(left);
      if (!viewedRef.current && v.currentTime > 1.5) {
        viewedRef.current = true;
        supabase.rpc("increment_post_views", { _post_id: post.id }).then(() => {});
      }
    };
    const onReady = () => setVideoReady(true);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("loadeddata", onReady);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("loadeddata", onReady);
    };
  }, [isReel, inView, post.id]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  const trailer = post.trailer_url ?? undefined;
  const coverIsVideo = !!post.cover_url && /\.(mov|mp4|webm|m4v)(\?|$)/i.test(post.cover_url);

  return (
    <>
      <article
        ref={cardRef}
        className="group relative cursor-pointer overflow-hidden rounded-2xl bg-surface shadow-card select-none"
        onClick={() => setOpen(true)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          className="relative w-full overflow-hidden bg-gradient-to-br from-surface-elevated to-surface"
          style={{ aspectRatio: mediaRatio ? `${mediaRatio}` : "3 / 4", maxHeight: `${MAX_CARD_PX}px` }}
        >
          {/* Skeleton shimmer while media hasn't entered viewport or finished loading */}
          {(!inView || (!isReel && !isVideo && !hasSlides && post.cover_url && !coverIsVideo && !coverLoaded && !coverFailed) || (isReel && !videoReady)) && (
            <Skeleton className="absolute inset-0 h-full w-full rounded-none" />
          )}

          {/* Multi-photo dot indicator (top of card) */}
          {hasSlides && (
            <div className="pointer-events-none absolute left-0 right-0 top-2 z-20 flex items-center justify-center gap-1">
              {allSlides.map((_, i) => (
                <span
                  key={i}
                  className={`h-1.5 rounded-full transition-all ${i === slideIdx ? "w-4 bg-white" : "w-1.5 bg-white/50"}`}
                />
              ))}
            </div>
          )}
          {hasSlides && (
            <span className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
              <Layers className="h-3 w-3" /> {allSlides.length}
            </span>
          )}

          {/* Visual — only mount once near viewport */}
          {inView && (isReel ? (
            <>
              {post.cover_url && !coverIsVideo && (
                <img
                  src={thumb(post.cover_url, 320)}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  decoding="async"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl opacity-60"
                />
              )}
              <AdaptiveVideo
                ref={videoRef}
                src={trailer}
                poster={post.cover_url && !coverIsVideo ? thumb(post.cover_url, 480) : undefined}
                autoPlay
                muted
                loop
                playsInline
                preload="auto"
                disablePictureInPicture
                disableRemotePlayback
                className={`pointer-events-none absolute inset-0 h-full w-full ${videoClamped ? "object-contain" : "object-cover"}`}
                controlsList="nodownload noplaybackrate noremoteplayback"
                onContextMenu={(e) => e.preventDefault()}
                onLoadedMetadata={handleVideoRatio}
              />

            </>
          ) : isVideo ? (
            <>
              {post.cover_url && (
                <img
                  src={thumb(post.cover_url, 320)}
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                  decoding="async"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl opacity-60"
                />
              )}
              <img
                src={thumb(post.cover_url, 480)}
                srcSet={coverSrcSet}
                sizes={coverSizes}
                alt={post.title}
                loading="lazy"
                decoding="async"
                fetchPriority="low"
                onLoad={(e) => { setCoverLoaded(true); handleImgRatio(e); }}
                className={`pointer-events-none absolute inset-0 h-full w-full ${coverClamped ? "object-contain" : "object-cover"}`}
              />
            </>


          ) : hasSlides ? (
            <div
              className="flex h-full w-full transition-transform duration-300"
              style={{ transform: `translateX(-${slideIdx * 100}%)` }}
              onTouchStart={(e) => ((e.currentTarget as any)._x = e.touches[0].clientX)}
              onTouchEnd={(e) => {
                const start = (e.currentTarget as any)._x ?? 0;
                const dx = e.changedTouches[0].clientX - start;
                if (dx < -30 && slideIdx < allSlides.length - 1) setSlideIdx((i) => i + 1);
                else if (dx > 30 && slideIdx > 0) setSlideIdx((i) => i - 1);
              }}
            >
              {allSlides.map((src, i) => {
                const srcSet = `${thumb(src, 320)} 320w, ${thumb(src, 480)} 480w, ${thumb(src, 720)} 720w`;
                return (
                  <div key={i} className="relative h-full w-full shrink-0 overflow-hidden">
                    <img
                      src={thumb(src, 320)}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      decoding="async"
                      className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl opacity-60"
                    />
                    <img
                      src={thumb(src, 480)}
                      srcSet={srcSet}
                      sizes={coverSizes}
                      alt={`${post.title} ${i + 1}`}
                      loading={i === 0 ? "eager" : "lazy"}
                      decoding="async"
                      fetchPriority={i === 0 ? "high" : "auto"}
                      draggable={false}
                      onLoad={handleSlideRatio(i)}
                      className={`relative h-full w-full ${slideClamped[i] ? "object-contain" : "object-cover"}`}
                    />
                  </div>
                );
              })}
            </div>
          ) : !coverFailed && post.cover_url && !coverIsVideo ? (
            <>
              <img
                src={thumb(post.cover_url, 320)}
                alt=""
                aria-hidden="true"
                loading="lazy"
                decoding="async"
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl opacity-60"
              />
              <img
                src={coverThumb}
                srcSet={coverSrcSet}
                sizes={coverSizes}
                alt={post.title}
                loading="lazy"
                decoding="async"
                onLoad={(e) => { setCoverLoaded(true); handleImgRatio(e); }}
                onError={() => setCoverFailed(true)}
                draggable={false}
                className={`pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-300 ${coverClamped ? "object-contain" : "object-cover"} ${coverLoaded ? "opacity-100" : "opacity-0"}`}
              />
            </>
          ) : (
            <div className="grid h-full w-full place-items-center p-4 text-center">
              <p className="font-display text-base font-semibold leading-snug">{post.title}</p>
            </div>
          ))}

          {/* Reel overlays: countdown top-left, mute toggle top-right */}
          {isReel && (
            <>
              <span className="absolute left-2 top-2 z-20 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white backdrop-blur-md">
                {fmtTime(remaining ?? 0)}
              </span>
              <button
                onClick={(e) => { e.stopPropagation(); setMuted((m) => !m); }}
                aria-label={muted ? "Unmute" : "Mute"}
                className="absolute right-2 top-2 z-20 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md"
              >
                {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            </>
          )}

          <div className="pointer-events-none absolute inset-0 z-[1] select-none" />
        </div>
      </article>

      {open && <PostDetailSheet post={post} onClose={() => setOpen(false)} />}
    </>
  );
}

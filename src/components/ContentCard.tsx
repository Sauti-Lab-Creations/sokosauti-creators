import { Volume2, VolumeX, Layers } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { type FeedPost } from "@/lib/posts.functions";
import { useInView } from "@/hooks/use-in-view";
import { useWatchTracker } from "@/hooks/use-watch-tracker";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { recordPostView } from "@/lib/postViews.functions";
import { publishPostMetricsRefresh } from "@/hooks/use-notifications";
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
  const recordView = useServerFn(recordPostView);
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [coverFailed, setCoverFailed] = useState(false);
  const [coverLoaded, setCoverLoaded] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [mediaRatio, setMediaRatio] = useState<number | null>(null);
  const [rawOutOfRange, setRawOutOfRange] = useState(false);
  const [slideRatios, setSlideRatios] = useState<Record<number, number>>({});
  const [slideOutOfRange, setSlideOutOfRange] = useState<Record<number, boolean>>({});
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewedRef = useRef(false);
  const { ref: cardRef, inView } = useInView<HTMLElement>("500px");
  useWatchTracker(post.id, videoRef);
  // Pinterest-style native-ratio card with a soft cap only on extremes.
  // Media whose native ratio is within [MIN_RATIO, MAX_RATIO] renders at its
  // native aspect ratio with zero cropping. Media outside that range is
  // clamped to the nearest cap and object-cover crops the excess — this is
  // the accepted tradeoff so no single card can dominate the screen.
  const MIN_RATIO = 3 / 4;   // 0.75 — soft cap for tall portraits
  const MAX_RATIO = 1.91;    // soft cap for extreme landscape
  const EPS = 0.01;
  const isOutOfRange = (r: number) =>
    isFinite(r) && r > 0 && (r < MIN_RATIO - EPS || r > MAX_RATIO + EPS);
  const reportRatio = (r: number, setOor: (v: boolean) => void) => {
    if (!isFinite(r) || r <= 0) return;
    const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, r));
    setMediaRatio(clamped);
    setOor(isOutOfRange(r));
    onRatio?.(post.id, clamped);
  };
  const handleImgRatio = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth && img.naturalHeight) {
      reportRatio(img.naturalWidth / img.naturalHeight, setRawOutOfRange);
    }
  };
  const handleVideoRatio = () => {
    const v = videoRef.current;
    if (v && v.videoWidth && v.videoHeight) {
      reportRatio(v.videoWidth / v.videoHeight, setRawOutOfRange);
    }
  };
  const handleSlideRatio = (idx: number) => (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (!img.naturalWidth || !img.naturalHeight) return;
    const raw = img.naturalWidth / img.naturalHeight;
    const oor = isOutOfRange(raw);
    setSlideRatios((r) => (r[idx] === raw ? r : { ...r, [idx]: raw }));
    setSlideOutOfRange((s) => (s[idx] === oor ? s : { ...s, [idx]: oor }));
    if (idx === slideIdx) reportRatio(raw, setRawOutOfRange);
  };

  const showSlide = (idx: number) => {
    setSlideIdx(idx);
    const raw = slideRatios[idx];
    if (raw) reportRatio(raw, setRawOutOfRange);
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
          recordView({ data: { postId: post.id, anonKey: getAnonViewerKey() } })
            .then((result) => publishPostMetricsRefresh({ postId: post.id, views: result?.views }))
            .catch(() => {});
      }
    };
    const onReady = () => setVideoReady(true);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("loadeddata", onReady);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("loadeddata", onReady);
    };
  }, [isReel, inView, post.id, recordView]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
  }, [muted]);

  const trailer = post.trailer_url ?? undefined;
  const coverIsVideo = !!post.cover_url && /\.(mov|mp4|webm|m4v)(\?|$)/i.test(post.cover_url);
  const singleMediaFit = "object-cover";

  return (
    <>
      <article
        ref={cardRef}
        className="group relative cursor-pointer overflow-hidden rounded-2xl bg-surface shadow-card select-none"
        onClick={() => setOpen(true)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          className="relative w-full overflow-hidden bg-surface"
          style={{
            aspectRatio: mediaRatio ? `${mediaRatio}` : "3 / 4",
          }}
        >
          {/* Skeleton shimmer while media hasn't entered viewport or finished loading */}
          {(!inView || (!isReel && !hasSlides && post.cover_url && !coverIsVideo && !coverLoaded && !coverFailed) || (isReel && !videoReady)) && (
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
                className={`pointer-events-none absolute inset-0 h-full w-full ${singleMediaFit}`}
                controlsList="nodownload noplaybackrate noremoteplayback"
                onContextMenu={(e) => e.preventDefault()}
                onLoadedMetadata={handleVideoRatio}
              />

            </>
          ) : isVideo ? (
            <>
              {!coverFailed && post.cover_url ? (
                <img
                  src={thumb(post.cover_url, 480)}
                  srcSet={coverSrcSet}
                  sizes={coverSizes}
                  alt={post.title}
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                  onLoad={(e) => { setCoverLoaded(true); handleImgRatio(e); }}
                  onError={() => setCoverFailed(true)}
                  className={`pointer-events-none absolute inset-0 h-full w-full ${singleMediaFit} transition-opacity duration-300 ${coverLoaded ? "opacity-100" : "opacity-0"}`}
                />
              ) : (
                <div className="grid h-full w-full place-items-center p-4 text-center">
                  <p className="font-display text-base font-semibold leading-snug">{post.title}</p>
                </div>
              )}
            </>


          ) : hasSlides ? (
            <div
              className="flex h-full w-full transition-transform duration-300"
              style={{ transform: `translateX(-${slideIdx * 100}%)` }}
              onTouchStart={(e) => ((e.currentTarget as any)._x = e.touches[0].clientX)}
              onTouchEnd={(e) => {
                const start = (e.currentTarget as any)._x ?? 0;
                const dx = e.changedTouches[0].clientX - start;
                if (dx < -30 && slideIdx < allSlides.length - 1) showSlide(slideIdx + 1);
                else if (dx > 30 && slideIdx > 0) showSlide(slideIdx - 1);
              }}
            >
              {allSlides.map((src, i) => {
                const srcSet = `${thumb(src, 320)} 320w, ${thumb(src, 480)} 480w, ${thumb(src, 720)} 720w`;
                return (
                  <div key={i} className="relative h-full w-full shrink-0 overflow-hidden">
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
                      className="relative h-full w-full object-cover"
                    />
                  </div>
                );
              })}
            </div>
          ) : !coverFailed && post.cover_url && !coverIsVideo ? (
            <>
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
                className={`pointer-events-none absolute inset-0 h-full w-full ${singleMediaFit} transition-opacity duration-300 ${coverLoaded ? "opacity-100" : "opacity-0"}`}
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

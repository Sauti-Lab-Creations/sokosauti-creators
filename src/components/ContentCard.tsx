import { Volume2, VolumeX, Layers, Maximize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { type FeedPost } from "@/lib/posts.functions";
import { useInView } from "@/hooks/use-in-view";
import { useWatchTracker } from "@/hooks/use-watch-tracker";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { recordPostView } from "@/lib/postViews.functions";
import { noteAttention, SIGNAL } from "@/lib/feed-taste";
import { publishPostMetricsRefresh } from "@/hooks/use-notifications";
import { Skeleton } from "@/components/ui/skeleton";
import { clampGridRatio } from "@/lib/media/feedRatio";
import { firstPaintRatio, homeFrame, homeFullChip, type FrameKind } from "@/lib/media/frames";
import { pollImageSize, probeImageSize } from "@/lib/media/headerPoll";
import { storedRatio, storedSeconds, storedSize } from "@/lib/media/storedShape";
import { homeImageSources, thumb } from "@/lib/media/thumb";
import { useUploadBusy } from "@/components/create/createStore";
import { FEED_FRAMES } from "@/components/create/flags";
import { t } from "@/components/posts/copy";
import { PhotoMatte } from "@/components/posts/PhotoMatte";
import { CarouselCounter } from "@/components/posts/CarouselIndicator";
import { displayTitle } from "@/lib/vocabulary";
import { PostDetailSheet } from "./PostDetailSheet";
import { AdaptiveVideo } from "./AdaptiveVideo";


function fmtTime(s: number) {
  if (!isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60).toString().padStart(2, "0");
  return `${m}:${r}`;
}

/** How long a tap waits for a second one (a double tap likes) before it acts alone. */
const DOUBLE_TAP_MS = 300;

/**
 * `variant`: "grid" for 2-column grids (explore more) — tapping opens the
 * post sheet; "feed" for the full-bleed single-column home feed, where the
 * card is media only (FeedPost adds the header, actions and caption):
 * tapping a photo opens the post sheet (all of it, whole), tapping a Home
 * video toggles sound, tapping a reel opens the Reels tab, and a double tap
 * fires `onDoubleTap` (like).
 */
export function ContentCard({
  post,
  onRatio,
  variant = "grid",
  onDoubleTap,
  initialRatio,
  onSlide,
}: {
  post: FeedPost;
  onRatio?: (postId: string, ratio: number) => void;
  variant?: "grid" | "feed";
  onDoubleTap?: () => void;
  /**
   * The box before the media loads, when the caller knows the file's shape (JustPosted's own
   * prepared files), so the card has its final shape at first paint.
   */
  initialRatio?: number;
  /**
   * A carousel's photo on screen changed (Home: FeedPost draws the dots in its action row, so the
   * card is no taller than a photo's).
   */
  onSlide?: (index: number) => void;
}) {
  const isFeed = variant === "feed";
  // The title as people read it: an old automatic "Reel by …" on a Home video reads "Video by …".
  const title = displayTitle(post);
  const navigate = useNavigate();
  const lastTap = useRef(0);
  // A single tap on a Home photo opens the sheet once no second tap (a like) follows.
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (tapTimer.current) clearTimeout(tapTimer.current);
    },
    [],
  );
  const recordView = useServerFn(recordPostView);
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [coverFailed, setCoverFailed] = useState(false);
  const [coverLoaded, setCoverLoaded] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [mediaRatio, setMediaRatio] = useState<number | null>(null);
  // The media's own width over height, once loaded (a Reel's "Full" chip).
  const [rawRatio, setRawRatio] = useState<number | null>(null);
  const [rawOutOfRange, setRawOutOfRange] = useState(false);
  // A Home video's length once its metadata loads (the Full chip for long-form).
  const [seconds, setSeconds] = useState<number | null>(null);
  const [slideRatios, setSlideRatios] = useState<Record<number, number>>({});
  const [onScreen, setOnScreen] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewedRef = useRef(false);
  const { ref: cardRef, inView } = useInView<HTMLElement>("500px");
  useWatchTracker(post.id, videoRef, { post, inGrid: true });
  // Home's frame (src/lib/media/frames.ts; owner, 1 Nov 2026, "B Instagram 4:5"): a photo,
  // carousel, GIF, Write cover or video (stored Reel) card is the full width at the media's own shape
  // kept within 4:5 to 1.91:1, with the media filling it; grid cards 1:2 to 2:1, letterboxed.
  const EPS = 0.01;
  const frameKind: FrameKind =
    post.type === "Reel" ? "Reel" : post.type === "Write" ? "Write" : "Photo";
  const clampRatio = isFeed ? (r: number) => homeFrame(frameKind, r, 1).ratio : clampGridRatio;
  const needsBackdrop = (raw: number | undefined, box: number | null) =>
    !!raw && !!box && Math.abs(raw - box) / box > EPS;
  const reportRatio = (r: number) => {
    if (!isFinite(r) || r <= 0) return;
    const clamped = clampRatio(r);
    setRawRatio(r);
    setMediaRatio(clamped);
    setRawOutOfRange(needsBackdrop(r, clamped));
    onRatio?.(post.id, clamped);
  };
  const handleImgRatio = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth && img.naturalHeight) reportRatio(img.naturalWidth / img.naturalHeight);
  };
  const handleVideoRatio = () => {
    const v = videoRef.current;
    if (v && v.videoWidth && v.videoHeight) reportRatio(v.videoWidth / v.videoHeight);
    if (v && Number.isFinite(v.duration) && v.duration > 0) setSeconds(v.duration);
  };
  // A carousel keeps the first photo's shape so the card doesn't resize while
  // swiping; on Home every slide fills it (a photo of another shape shows its
  // middle), in a grid card it is letterboxed.
  const handleSlideRatio = (idx: number) => (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (!img.naturalWidth || !img.naturalHeight) return;
    const raw = img.naturalWidth / img.naturalHeight;
    setSlideRatios((r) => (r[idx] === raw ? r : { ...r, [idx]: raw }));
    if (idx === 0) reportRatio(raw);
  };

  const showSlide = (idx: number) => {
    setSlideIdx(idx);
    onSlide?.(idx);
  };

  const isReel = post.type === "Reel";
  const isVideo = post.type === "Video";
  const hasSlides = post.type === "Photo" && post.slides && post.slides.length > 1;
  const allSlides = hasSlides ? post.slides : [];

  // Responsive thumbnails: a grid card is ~half the phone width, a feed card
  // spans the full width, so the feed variant requests sharper sources.
  const W = isFeed ? 720 : 480;
  const coverThumb = thumb(post.cover_url, W);

  // Reel countdown of remaining time (playback follows on-screen state below).
  useEffect(() => {
    if (!isReel || !inView) return;
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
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

  // Only play grid reels while they're actually on screen, so they don't
  // burn data off-screen and watch time reflects real attention.
  useEffect(() => {
    const el = cardRef.current;
    if (!isReel || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting && e.intersectionRatio >= 0.5), {
      threshold: [0, 0.5, 1],
    });
    io.observe(el);
    return () => io.disconnect();
  }, [isReel, cardRef]);

  // Reels pause while the create flow is open or a post is uploading, so the upload keeps the
  // network and memory (spec 2.5).
  const createBusy = useUploadBusy();
  useEffect(() => {
    const v = videoRef.current;
    if (!isReel || !inView || !v) return;
    if (onScreen && !createBusy) v.play().catch(() => {});
    else v.pause();
  }, [isReel, inView, onScreen, createBusy]);

  const trailer = post.trailer_url ?? undefined;
  const coverIsVideo = !!post.cover_url && /\.(mov|mp4|webm|m4v)(\?|$)/i.test(post.cover_url);
  // Home's cover (owner, 1 Nov 2026, choosing "B Instagram 4:5" after #40 reached production: "Every
  // card fills the width at Instagram's height, no black space"): every photo, slide and video fills
  // its 4:5 to 1.91:1 card, centred, with no matte; taller is trimmed top and bottom, wider at the
  // sides, and the post sheet (a tap, or Full) shows all of it. A grid card letterboxes on black.
  // A carousel slide has no opacity gate (Chromium paints it while it streams in, before its load
  // event): on Home it fills the box drawn now whatever its shape, so nothing moves when it loads.
  const singleMediaFit = isFeed ? "object-cover object-center" : "object-contain";
  const photoPost = isFeed && (post.type === "Photo" || post.type === "Write");
  // The box before the media is known (reels-rename 5.3): the caller's ratio, else the size stored
  // with the post (migration 0025, while MEDIA_SHAPE_ENABLED is on), else the size read from the
  // photo's header while it loads (a video's poster, the cover captured at the clip's shape, below),
  // else 4:5, each through Home's frame (3:4 before FEED_FRAMES). Every card is at
  // most 4:5, so only a square or wide one changes from the 4:5 first box; cards mount their media
  // 500 px early, so that change is normally off screen, and the browser's scroll anchoring keeps
  // the post on screen still when a card above it changes.
  const [headerSize, setHeaderSize] = useState<{ w: number; h: number } | null>(null);
  const headerImg = useRef<HTMLImageElement | null>(null);
  const stored = storedSize(post);
  const placeholderRatio = isFeed
    ? FEED_FRAMES
      ? firstPaintRatio(frameKind, { initial: initialRatio, stored, header: headerSize })
      : clampRatio(initialRatio ?? storedRatio(post) ?? 0.75)
    : clampGridRatio(initialRatio ?? storedRatio(post) ?? 0.8);
  useEffect(() => {
    const img = headerImg.current;
    if (!isFeed || !FEED_FRAMES || !inView || mediaRatio !== null || headerSize || !img) return;
    return pollImageSize(img, (w, h) => setHeaderSize({ w, h }));
  }, [isFeed, inView, mediaRatio, headerSize]);
  // A Home video has no <img> of its own: its poster is read the same way, from a detached image of
  // the same URL (one request), so a square or wide video takes its shape before its metadata. Its
  // load answers too, after the header poll has given up (a poster slower than 5 s). A stored size
  // is the clip's own, so the poster isn't read then.
  const posterUrl =
    isFeed && isReel && post.cover_url && !coverIsVideo ? thumb(post.cover_url, W) : null;
  const hasStored = stored !== null;
  useEffect(() => {
    if (!FEED_FRAMES || !inView || !posterUrl || mediaRatio !== null || headerSize || hasStored) {
      return;
    }
    if (typeof Image === "undefined") return;
    return probeImageSize(posterUrl, (w, h) => setHeaderSize({ w, h }));
  }, [inView, posterUrl, mediaRatio, headerSize, hasStored]);
  // A video its card trims (a 9:16 phone video in its 4:5 card) or a long one: the "Full" chip
  // shows the whole video bigger, with controls, in the post sheet (create-v3 1.5; reels-rename 4:
  // also for a video over a minute). Its shape comes from the metadata, else the poster's header,
  // the stored size (0025) or JustPosted's prepared cover; its length from the metadata, else the
  // stored length.
  // Bottom-left, where Home's floating + button can't cover it (it sat under the button on
  // JustPosted's card at 390 px).
  const firstRaw = headerSize
    ? headerSize.w / headerSize.h
    : stored
      ? stored.w / stored.h
      : initialRatio && initialRatio > 0 && Number.isFinite(initialRatio)
        ? initialRatio
        : null;
  const fullChip =
    FEED_FRAMES &&
    isFeed &&
    isReel &&
    homeFullChip(rawRatio ?? firstRaw, seconds ?? storedSeconds(post));
  // Each image's renditions: on Home at the width its cover draws it (wider than the card for a
  // panorama or a wide slide in a tall carousel's card: homeImageSources), in a grid half the phone.
  const sources = (url: string, raw: number | null | undefined) =>
    isFeed
      ? homeImageSources(url, raw, mediaRatio ?? placeholderRatio)
      : {
          srcSet: [320, 480, 720].map((w) => `${thumb(url, w)} ${w}w`).join(", "),
          sizes: "(max-width: 640px) 50vw, 240px",
        };
  const coverSources = post.cover_url ? sources(post.cover_url, rawRatio ?? firstRaw) : null;
  // A grid card letterboxes capped shapes on plain black (no blurred copy of the photo).
  const showBackdrop = !isFeed && (hasSlides
    ? needsBackdrop(slideRatios[slideIdx], mediaRatio)
    : rawOutOfRange);

  return (
    <>
      <article
        ref={cardRef}
        className={`group relative overflow-hidden bg-surface select-none ${
          isFeed ? "" : "cursor-pointer rounded-2xl shadow-card"
        }`}
        onClick={() => {
          if (!isFeed) {
            noteAttention(post, SIGNAL.open);
            setOpen(true);
            return;
          }
          const now = Date.now();
          if (now - lastTap.current < DOUBLE_TAP_MS) {
            lastTap.current = 0;
            if (tapTimer.current) clearTimeout(tapTimer.current);
            tapTimer.current = null;
            onDoubleTap?.();
            return;
          }
          lastTap.current = now;
          if (photoPost) {
            // The whole post is one tap away: the sheet shows every photo whole (owner, 1 Nov 2026).
            if (tapTimer.current) clearTimeout(tapTimer.current);
            tapTimer.current = setTimeout(() => {
              tapTimer.current = null;
              noteAttention(post, SIGNAL.open);
              setOpen(true);
            }, DOUBLE_TAP_MS);
          } else if (isVideo) {
            noteAttention(post, SIGNAL.open);
            navigate({ to: "/reels", search: { p: post.id } });
          } else if (isReel) {
            setMuted((m) => !m);
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          className="relative w-full overflow-hidden bg-surface"
          style={{
            aspectRatio: `${mediaRatio ?? placeholderRatio}`,
          }}
        >
          {/* Skeleton shimmer while media hasn't entered viewport or finished loading */}
          {(!inView || (!isReel && !hasSlides && post.cover_url && !coverIsVideo && !coverLoaded && !coverFailed) || (isReel && !videoReady)) && (
            <Skeleton className="absolute inset-0 h-full w-full rounded-none" />
          )}

          {inView && showBackdrop && <PhotoMatte />}

          {/* A grid card's carousel: dots over the top and the photo count. */}
          {hasSlides && !isFeed && (
            <div className="pointer-events-none absolute left-0 right-0 top-2 z-20 flex items-center justify-center gap-1">
              {allSlides.map((_, i) => (
                <span
                  key={i}
                  className={`h-1.5 rounded-full transition-all ${i === slideIdx ? "w-4 bg-white" : "w-1.5 bg-white/50"}`}
                />
              ))}
            </div>
          )}
          {hasSlides && !isFeed && (
            <span className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-xs font-semibold text-white backdrop-blur-md">
              <Layers className="h-3 w-3" /> {allSlides.length}
            </span>
          )}
          {/* Home's carousel (reels-rename 5.2): where you are, "1/5", top-right; its dots are in
              FeedPost's action row (onSlide), not in a row of their own under the card. */}
          {hasSlides && isFeed && <CarouselCounter index={slideIdx} count={allSlides.length} />}

          {/* Visual — only mount once near viewport */}
          {inView && (isReel ? (
            <>
              <AdaptiveVideo
                ref={videoRef}
                src={trailer}
                poster={post.cover_url && !coverIsVideo ? thumb(post.cover_url, W) : undefined}
                autoPlay={onScreen}
                muted
                loop
                playsInline
                // Long-form is on Home now (reels-rename 4): only the metadata until at least half
                // of the card is on screen, then the video itself.
                preload={onScreen ? "auto" : "metadata"}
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
                  src={thumb(post.cover_url, W)}
                  srcSet={coverSources?.srcSet}
                  sizes={coverSources?.sizes}
                  alt={title}
                  loading="lazy"
                  decoding="async"
                  fetchPriority="low"
                  onLoad={(e) => { setCoverLoaded(true); handleImgRatio(e); }}
                  onError={() => setCoverFailed(true)}
                  className={`pointer-events-none absolute inset-0 h-full w-full ${singleMediaFit} transition-opacity duration-300 ${coverLoaded ? "opacity-100" : "opacity-0"}`}
                />
              ) : (
                <div className="grid h-full w-full place-items-center p-4 text-center">
                  <p className="font-display text-base font-semibold leading-snug">{title}</p>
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
                const { srcSet, sizes } = sources(
                  src,
                  slideRatios[i] ?? (i === 0 ? firstRaw : null),
                );
                return (
                  <div key={i} className="relative h-full w-full shrink-0 overflow-hidden">
                    <img
                      ref={(el) => {
                        if (i === 0) headerImg.current = el;
                      }}
                      src={thumb(src, W)}
                      srcSet={srcSet}
                      sizes={sizes}
                      alt={`${title} ${i + 1}`}
                      loading={i === 0 ? "eager" : "lazy"}
                      decoding="async"
                      fetchPriority={i === 0 ? "high" : "auto"}
                      draggable={false}
                      onLoad={handleSlideRatio(i)}
                      className={`relative h-full w-full ${singleMediaFit}`}
                    />
                  </div>
                );
              })}
            </div>
          ) : !coverFailed && post.cover_url && !coverIsVideo ? (
            <>
              <img
                ref={headerImg}
                src={coverThumb}
                srcSet={coverSources?.srcSet}
                sizes={coverSources?.sizes}
                alt={title}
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
              <p className="font-display text-base font-semibold leading-snug">{title}</p>
            </div>
          ))}

          {/* Reel overlays: countdown top-left, mute toggle top-right */}
          {isReel && (
            <>
              <span className="absolute left-2 top-2 z-20 rounded-md bg-black/55 px-2 py-0.5 text-xs font-semibold tabular-nums text-white backdrop-blur-md">
                {fmtTime(remaining ?? 0)}
              </span>
              <button
                onClick={(e) => { e.stopPropagation(); setMuted((m) => !m); }}
                aria-label={muted ? "Unmute" : "Mute"}
                className="absolute right-2 top-2 z-20 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur-md"
              >
                {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
              {fullChip && (
                <button
                  type="button"
                  aria-label={t("card.full.a11y")}
                  onClick={(e) => {
                    e.stopPropagation();
                    noteAttention(post, SIGNAL.open);
                    setOpen(true);
                  }}
                  className="absolute bottom-2.5 left-2.5 z-20 inline-flex h-7 items-center gap-1 rounded-full bg-black/55 px-2.5 text-[12px] font-semibold leading-4 text-white backdrop-blur-md before:absolute before:-inset-2.5 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                  {t("card.full")}
                </button>
              )}
            </>
          )}

          {/* A tap on a Home photo opens the post sheet (all of it); from the keyboard, this button
              does, shown where Full sits on a video once it has focus. */}
          {photoPost && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                noteAttention(post, SIGNAL.open);
                setOpen(true);
              }}
              className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:bottom-2.5 focus-visible:left-2.5 focus-visible:z-20 focus-visible:inline-flex focus-visible:h-7 focus-visible:items-center focus-visible:rounded-full focus-visible:bg-black/55 focus-visible:px-2.5 focus-visible:text-[12px] focus-visible:font-semibold focus-visible:leading-4 focus-visible:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {t("card.open")}
            </button>
          )}

          <div className="pointer-events-none absolute inset-0 z-[1] select-none" />
        </div>
      </article>

      {/* A carousel opens at the photo the card shows: the one whose part was trimmed here. */}
      {open && (
        <PostDetailSheet post={post} initialSlide={slideIdx} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

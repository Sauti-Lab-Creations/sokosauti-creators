// The Reels tab (/reels; owner, 1 Nov 2026: the Videos tab renamed). Reels are stored posts.type
// 'Video' (src/lib/vocabulary.ts). The route (src/routes/reels.tsx) is thin: head, search, loader;
// /videos redirects there (src/routes/videos.tsx), so old links keep working.
//
// The layout (reels-rename 7, REELS_LAYOUT): full screen and edge to edge, each reel whole at its own
// shape in a column between the top of the screen and a solid dock (`reelPlace` in frames.ts). A tall
// reel carries its chrome over it ("overlay"); a wide, square or, on a tall phone, 4:5 or 3:4 reel
// has it underneath on black ("stacked"), the two centred under the top bar. A wide reel (r ≥ 1.2)
// can go full screen. A slide's height never changes, so its layout settling moves nothing outside it.
import { useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { Volume2, VolumeX, ChevronLeft, X } from "lucide-react";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { recordPostView } from "@/lib/postViews.functions";
import { type FeedPost } from "@/lib/posts.functions";
import { feedCaption } from "@/lib/feed-caption";
import { useMyInteractions } from "@/hooks/use-my-interactions";
import { publishPostMetricsRefresh, usePostMetrics } from "@/hooks/use-notifications";
import { useWatchTracker } from "@/hooks/use-watch-tracker";
import { usePersonalFeed } from "@/hooks/use-personal-feed";
import { noteAttention, noteImpression, SIGNAL } from "@/lib/feed-taste";
import { AdaptiveVideo } from "@/components/AdaptiveVideo";
import { BottomNav } from "@/components/AppShell";
import { CommentsPanel } from "@/components/CommentsPanel";
import { POST_MENU } from "@/components/create/flags";
import { RootSnackbar } from "@/components/create/RootSnackbar";
import { useLowTier } from "@/components/create/shellUi";
import { t } from "@/components/posts/copy";
import { openPostOptions } from "@/components/posts/postActions";
import { PostActionsHost } from "@/components/posts/PostActionsHost";
import { targetFromFeed } from "@/components/posts/postOptions";
import { VideoSlideChrome } from "@/components/videos/VideoSlideChrome";
import { REEL_INFO, REEL_STAGE_MAX_W, REEL_TOP_BAR } from "@/lib/media/frames";
import { labelOf } from "@/lib/paidLabel";
import { cn } from "@/lib/utils";
import {
  enterFullscreen,
  exitFullscreen,
  focusBack,
  focusOpener,
  fullscreenSupported,
  offersFullscreen,
  unlockOrientation,
} from "./fullscreen";
import { LAYOUT_ON, REELS_PAGER_HEIGHT, captionRoom, slidePlace, type ReelStage } from "./layout";
import { watchQuery } from "./watchQuery";

type Tab = "explore" | "foryou" | "following";

/** The layout settling into a reel's real shape: 120 ms, none with reduced motion or on the low tier. */
const SETTLE =
  "transition-[left,top,width,height] duration-[120ms] ease-out motion-reduce:transition-none";

/** A 48 px round control over a reel. */
const ROUND = cn(
  "pointer-events-auto grid shrink-0 place-items-center rounded-full bg-white/10 backdrop-blur-md",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
  LAYOUT_ON ? "h-12 w-12" : "h-10 w-10",
);

function isPlayableVideoUrl(value: string | null | undefined) {
  return !!value && /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i.test(value);
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * The column every reel is laid out in: the pager's size (the screen above the dock, at most 480
 * wide), where the top bar's controls end, and the stacked block's budget at this text size (184 px
 * at 16 px; Android's font scale grows it). Null until measured (the server's render).
 */
function useReelStage(
  pager: RefObject<HTMLDivElement | null>,
  bar: RefObject<HTMLDivElement | null>,
): ReelStage | null {
  const [stage, setStage] = useState<ReelStage | null>(null);
  useIsoLayoutEffect(() => {
    const el = pager.current;
    if (!LAYOUT_ON || !el) return;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      const row = bar.current?.getBoundingClientRect();
      const font = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const next: ReelStage = {
        w: Math.min(el.clientWidth, REEL_STAGE_MAX_W),
        h: el.clientHeight,
        topBar: row ? Math.round(row.bottom - top) : REEL_TOP_BAR,
        info: Math.round((REEL_INFO * font) / 16),
      };
      setStage((s) =>
        s && s.w === next.w && s.h === next.h && s.topBar === next.topBar && s.info === next.info
          ? s
          : next,
      );
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    if (bar.current) ro?.observe(bar.current);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [pager, bar]);
  return stage;
}

/** The page. `sharedPostId` (`?p=`) puts that reel first. */
export function ReelsPage({ sharedPostId }: { sharedPostId?: string }) {
  const { data } = useSuspenseQuery(watchQuery);
  const posts = data.posts;
  const [tab, setTab] = useState<Tab>("foryou");
  const { followingIds, subscribedCreatorIds } = useMyInteractions();
  const navigate = useNavigate();
  const [muted, setMuted] = useState(true);
  const lowTier = useLowTier();
  const pagerRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const stage = useReelStage(pagerRef, barRef);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);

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
  // For You: when a reel holds the viewer, similar ones are lined up next.
  const { items: list, markReached } = usePersonalFeed(ranked, {
    lookahead: 0,
    resetKey: tab,
    pull: tab === "foryou" ? 3 : 0,
  });

  const tabName: Record<Tab, string> = {
    explore: t("reels.tab.explore"),
    foryou: t("reels.tab.foryou"),
    following: t("reels.tab.following"),
  };

  return (
    <main className="fixed inset-0 z-40 bg-black text-white">
      <h1 className="sr-only">{t("videos.h1")}</h1>
      {/* Top bar: Back, the tabs, the sound. 24 px of padding and 48 px controls (7.4). */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/60 to-transparent px-4 pb-10",
          LAYOUT_ON ? "mx-auto max-w-[480px]" : "pt-6",
        )}
        style={
          LAYOUT_ON ? { paddingTop: "calc(1.5rem + env(safe-area-inset-top, 0px))" } : undefined
        }
      >
        <div ref={barRef} className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate({ to: "/" })}
            aria-label={t("reels.back.a11y")}
            className={ROUND}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden />
          </button>
          <div
            className={cn(
              "pointer-events-auto flex items-center gap-1 text-sm font-semibold",
              // Large text: the tabs stay on one line and the group scrolls, centred while it fits.
              LAYOUT_ON && "scrollbar-hide mx-1 min-w-0 flex-1 justify-center-safe overflow-x-auto",
            )}
          >
            {(["explore", "foryou", "following"] as Tab[]).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                aria-pressed={tab === k}
                className={cn(
                  "relative px-1.5",
                  LAYOUT_ON
                    ? "min-h-12 shrink-0 whitespace-nowrap rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                    : "pb-1",
                  tab === k ? "text-white" : "text-white/60",
                )}
              >
                {tabName[k]}
                {tab === k && (
                  <span
                    className={cn(
                      "absolute left-1/2 h-0.5 w-6 -translate-x-1/2 rounded-full bg-white",
                      LAYOUT_ON ? "bottom-2" : "-bottom-0",
                    )}
                  />
                )}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? t("reels.soundOn.a11y") : t("reels.soundOff.a11y")}
            className={ROUND}
          >
            {muted ? (
              <VolumeX className="h-5 w-5" aria-hidden />
            ) : (
              <Volume2 className="h-5 w-5" aria-hidden />
            )}
          </button>
        </div>
      </div>

      {/* Snap-scroll pager: above the dock with the layout, the whole screen without it. */}
      <div
        ref={pagerRef}
        data-reels-pager
        className={cn(
          "w-full snap-y snap-mandatory overflow-y-auto overscroll-none",
          !LAYOUT_ON && "h-[100dvh]",
        )}
        style={LAYOUT_ON ? { height: REELS_PAGER_HEIGHT } : undefined}
      >
        {list.length === 0 ? (
          <div className="grid h-full w-full place-items-center px-6 text-center text-sm text-white/70">
            {data.unavailable ? (
              <div>
                <p className="font-semibold text-white">Undergoing System Maintenance</p>
                <p className="mt-1 text-xs">We will be back soon. Thank you for your patience.</p>
              </div>
            ) : (
              <div>
                <p className="font-semibold">{t("reels.empty.title")}</p>
                <p className="mt-1 text-xs">
                  {tab === "following" ? t("reels.empty.following") : t("reels.empty.body")}
                </p>
              </div>
            )}
          </div>
        ) : (
          list.map((p, i) => (
            <ReelSlide
              key={p.id}
              post={p}
              muted={muted}
              onToggleMute={toggleMute}
              priority={i === 0}
              nextSrc={list[i + 1]?.trailer_url ?? undefined}
              onActive={() => markReached(i)}
              stage={stage}
              lowTier={lowTier}
            />
          ))
        )}
      </div>
      <BottomNav dark solid={LAYOUT_ON} />
      {/* /reels has no AppShell: the page mounts the snackbar and the post sheets itself. */}
      <RootSnackbar lowTier={lowTier} />
      <PostActionsHost />
    </main>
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

function ReelSlide({
  post,
  muted,
  onToggleMute,
  priority,
  nextSrc,
  onActive,
  stage,
  lowTier,
}: {
  post: FeedPost;
  muted: boolean;
  onToggleMute: () => void;
  priority: boolean;
  nextSrc?: string;
  onActive: () => void;
  stage: ReelStage | null;
  lowTier: boolean;
}) {
  const recordView = useServerFn(recordPostView);
  const ref = useRef<HTMLElement>(null);
  const vref = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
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
  // The reel's shape, from the first source known (7.4): the stored size once v3b's 0025 is on, the
  // poster's size once it loads, then the video's own once its metadata arrives; else 9:16.
  const [posterRatio, setPosterRatio] = useState<number | null>(null);
  const [videoRatio, setVideoRatio] = useState<number | null>(null);
  const ratio = videoRatio ?? posterRatio;
  const [infoHeight, setInfoHeight] = useState<number | null>(null);
  const [canFull, setCanFull] = useState(false);
  const [full, setFull] = useState(false);
  const fullRef = useRef(false);
  const [settled, setSettled] = useState(false);
  const src = post.trailer_url ?? undefined;
  const poster = post.cover_url || undefined;
  const posterIsVideo = !!poster && /\.(mp4|m4v|mov|webm)(\?|$)/i.test(poster);
  const shouldMountVideo = !!src && active;

  const place = slidePlace(ratio, stage, infoHeight);
  const stacked = !commentsOpen && place?.layout === "stacked";
  const offerFull = !!place && offersFullscreen(place.wide, canFull);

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
        // In full screen the slide sits behind the reel and may read as hidden: it stays active.
        if (!isActive && fullRef.current) return;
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

  // The poster's size, read once (the video element shows the poster but doesn't tell its size).
  useEffect(() => {
    if (!LAYOUT_ON || !poster || posterIsVideo || typeof Image === "undefined") return;
    const img = new Image();
    let live = true;
    img.onload = () => {
      if (live && img.naturalWidth && img.naturalHeight) {
        setPosterRatio(img.naturalWidth / img.naturalHeight);
      }
    };
    img.src = poster;
    return () => {
      live = false;
      img.onload = null;
    };
  }, [poster, posterIsVideo]);

  // The stacked block's drawn height centres it with the reel.
  useEffect(() => {
    const el = infoRef.current;
    if (!stacked || !el) return;
    const measure = () => setInfoHeight(el.offsetHeight || null);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stacked]);

  // The settle animates only changes after the first placement, never the first paint.
  useEffect(() => {
    if (!place || settled) return;
    const id = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(id);
  }, [place, settled]);

  // Full screen (7.3): offered where the browser can; leaving it by any path unlocks the
  // orientation and comes back to this slide. Focus follows (WCAG 2.4.3): in, to "Exit full
  // screen"; out, back to the Full screen button that opened it.
  const openerRef = useRef<ReturnType<typeof focusOpener>>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setCanFull(fullscreenSupported());
    const onChange = () => {
      const now = !!mediaRef.current && document.fullscreenElement === mediaRef.current;
      const was = fullRef.current;
      fullRef.current = now;
      setFull(now);
      if (was && !now) {
        unlockOrientation();
        requestAnimationFrame(() => {
          ref.current?.scrollIntoView({ block: "start" });
          focusBack(openerRef.current, ref.current);
          openerRef.current = null;
        });
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Only the slide in full screen draws Exit, so its focus moves there as soon as it is drawn.
  useEffect(() => {
    if (full) exitRef.current?.focus({ preventScroll: true });
  }, [full]);

  const goFull = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    openerRef.current = focusOpener();
    void enterFullscreen(el).then((ok) => {
      if (!ok) openerRef.current = null;
    });
  }, []);

  const mediaBox: CSSProperties | undefined =
    place && !commentsOpen
      ? { left: place.media.x, top: place.media.y, width: place.media.w, height: place.media.h }
      : undefined;

  return (
    <section
      ref={ref}
      className={cn(
        "relative flex w-full snap-start snap-always flex-col overflow-hidden bg-black",
        LAYOUT_ON ? "h-full" : "h-[100dvh]",
      )}
    >
      {/* The stage: the column the reel lives in. It shrinks to the top 45dvh when comments open. */}
      <div
        className={cn(
          "relative w-full overflow-hidden bg-black transition-[height] duration-300",
          LAYOUT_ON && "mx-auto max-w-[480px]",
          commentsOpen ? "h-[45dvh]" : LAYOUT_ON ? "h-full" : "h-[100dvh]",
        )}
      >
        <div
          ref={mediaRef}
          data-reel-media={place && !commentsOpen ? place.layout : "fill"}
          className={cn(
            "absolute bg-black",
            mediaBox ? null : "inset-0",
            settled && !lowTier && mediaBox && SETTLE,
          )}
          style={mediaBox}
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
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth && v.videoHeight) setVideoRatio(v.videoWidth / v.videoHeight);
              }}
              onContextMenu={(e) => e.preventDefault()}
            />
          ) : poster && !posterIsVideo ? (
            <img
              src={poster}
              alt=""
              aria-hidden="true"
              className="absolute inset-0 h-full w-full bg-black object-contain"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth && img.naturalHeight) {
                  setPosterRatio((r) => r ?? img.naturalWidth / img.naturalHeight);
                }
              }}
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-xs text-white/60">
              {t("reels.loading")}
            </div>
          )}

          {full && (
            // In full screen: the reel on black, an exit button and the sound, nothing else.
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
              <button
                ref={exitRef}
                type="button"
                onClick={exitFullscreen}
                aria-label={t("reels.exitFullscreen.a11y")}
                className={cn(ROUND, "h-12 w-12 bg-black/50")}
              >
                <X className="h-6 w-6" aria-hidden />
              </button>
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={muted ? t("reels.soundOn.a11y") : t("reels.soundOff.a11y")}
                className={cn(ROUND, "h-12 w-12 bg-black/50")}
              >
                {muted ? (
                  <VolumeX className="h-6 w-6" aria-hidden />
                ) : (
                  <Volume2 className="h-6 w-6" aria-hidden />
                )}
              </button>
            </div>
          )}
        </div>

        {active && canWarmNext && nextSrc && /\.m3u8(\?|$)/i.test(nextSrc) && (
          <link rel="prefetch" as="fetch" href={nextSrc} crossOrigin="anonymous" />
        )}

        {!commentsOpen &&
          (stacked && place && stage ? (
            <div
              ref={infoRef}
              data-reel-stacked
              className={cn("absolute inset-x-0 z-20", settled && !lowTier && SETTLE)}
              style={{ top: place.media.y + place.media.h }}
            >
              <VideoSlideChrome
                layout="stacked"
                post={post}
                caption={feedCaption(post)}
                label={labelOf(post)}
                ratio={ratio}
                metrics={metrics}
                onOpenComments={() => {
                  noteAttention(post, SIGNAL.open);
                  setCommentsOpen(true);
                }}
                captionExpanded={captionExpanded}
                onToggleCaption={() => setCaptionExpanded((v) => !v)}
                captionMax={captionRoom(place, stage)}
                onMore={POST_MENU ? () => openOptions(post, metrics) : undefined}
                onFullscreen={offerFull ? goFull : undefined}
              />
            </div>
          ) : (
            <VideoSlideChrome
              // Overlay offsets count from the slide's bottom, the dock's top, which holds before
              // the column is measured too (the server's render, the first paint of a shared link),
              // so the caption and rail don't jump 64 px when the page hydrates.
              layout={LAYOUT_ON ? "overlay" : undefined}
              width={place ? `${place.stage.w}px` : undefined}
              post={post}
              caption={feedCaption(post)}
              label={labelOf(post)}
              ratio={ratio}
              metrics={metrics}
              onOpenComments={() => {
                noteAttention(post, SIGNAL.open);
                setCommentsOpen(true);
              }}
              captionExpanded={captionExpanded}
              onToggleCaption={() => setCaptionExpanded((v) => !v)}
              onMore={POST_MENU ? () => openOptions(post, metrics) : undefined}
              onFullscreen={offerFull ? goFull : undefined}
            />
          ))}
      </div>

      {commentsOpen && (
        <CommentsPanel postId={post.id} onClose={() => setCommentsOpen(false)} />
      )}
    </section>
  );
}

/** Post options for your own reel (create-v3 3.1), with the counts as they show. */
function openOptions(post: FeedPost, metrics: { likes: number; comments: number }) {
  openPostOptions(
    { ...targetFromFeed(post), likes: metrics.likes, comments: metrics.comments },
    "videos",
  );
}

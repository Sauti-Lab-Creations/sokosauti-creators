// The Reels tab (/reels; owner, 1 Nov 2026: the Videos tab renamed). Reels are stored posts.type
// 'Video' (src/lib/vocabulary.ts). The route (src/routes/reels.tsx) is thin: head, search, loader;
// /videos redirects there (src/routes/videos.tsx), so old links keep working.
//
// The layout (owner, 1 Nov 2026: "It should be like the rest ... the content fits well inside the
// phone screens ... the bottom navigation was not disappear as it should be when a user starts to
// scroll down just as in home feed"; reels-fix/SPEC.md, REELS_LAYOUT): one layout for every reel.
// Each slide is the whole screen; its reel is drawn whole (contain), centred on black in an area of
// a column at most 480 px wide, with the same chrome over it whatever its shape. The dock hides like
// Home's (dock.ts): a slide is laid out above the dock when it is behind the reel at rest or is that
// reel with the dock shown, else on the whole screen, so every reel arrives laid out for the dock
// state it rests with and never moves when the dock does. The chrome lifts with the dock
// (`--reels-lift`). A wide reel (r ≥ 1.2) can go full screen.
import { useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Volume2, VolumeX, ChevronLeft, Maximize2, X } from "lucide-react";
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
import { openPostOptions, usePatched } from "@/components/posts/postActions";
import { PostActionsHost } from "@/components/posts/PostActionsHost";
import { targetFromFeed } from "@/components/posts/postOptions";
import { ReelGradient, VideoSlideChrome } from "@/components/videos/VideoSlideChrome";
import { REEL_WIDE } from "@/lib/media/frames";
import { storedRatio } from "@/lib/media/storedShape";
import { labelOf } from "@/lib/paidLabel";
import { cn } from "@/lib/utils";
import { slideArea, useReelsDock } from "./dock";
import {
  FULLSCREEN_BUTTON,
  enterFullscreen,
  exitFullscreen,
  focusBack,
  focusOpener,
  fullscreenSupported,
  offersFullscreen,
  unlockOrientation,
} from "./fullscreen";
import { LAYOUT_ON, REELS_DOCK, REELS_DOCK_AREA, REELS_LIFT_VAR } from "./layout";
import { watchQuery } from "./watchQuery";

type Tab = "explore" | "foryou" | "following";

/** A 48 px round control over a reel. */
const ROUND = cn(
  "pointer-events-auto grid shrink-0 place-items-center rounded-full bg-white/10 backdrop-blur-md",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
  LAYOUT_ON ? "h-12 w-12" : "h-10 w-10",
);

function isPlayableVideoUrl(value: string | null | undefined) {
  return !!value && /\.(mp4|m4v|mov|webm|m3u8)(\?|$)/i.test(value);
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
  const backRef = useRef<HTMLButtonElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  // The dock hides like Home's (reels-fix 1.4, 3). If it hides with focus inside it, focus goes to
  // Back first, never to a link off screen. A scrolling key pressed on a reel's button that brings
  // another reel to rest moves focus to that reel's first control, so the next Tab goes on from
  // the reel on screen (IA-1).
  const dock = useReelsDock(
    pagerRef,
    () => {
      const at = document.activeElement;
      if (at && dockRef.current?.contains(at)) backRef.current?.focus({ preventScroll: true });
    },
    LAYOUT_ON,
    (index) => {
      const pager = pagerRef.current;
      const at = document.activeElement;
      const slide = pager?.querySelectorAll<HTMLElement>(":scope > section")[index];
      if (!pager || !slide || !at || !pager.contains(at) || slide.contains(at)) return;
      const first = [...slide.querySelectorAll<HTMLElement>("button, a[href]")].find(
        (b) => b.getClientRects().length > 0,
      );
      first?.focus({ preventScroll: true });
    },
  );
  // Keyboard focus moving into the hidden dock (Tab past the last reel, a screen reader's jump to
  // the navigation) shows it, and the reel at rest is laid out above it, easing in the dock's time
  // (none with reduced motion), so nothing of it is under the dock (IA-1).
  const [eased, setEased] = useState<number | null>(null);
  useEffect(() => setEased(null), [dock.rest.index]);
  const showDockForFocus = () => {
    if (!LAYOUT_ON || dock.shown) return;
    setEased(dock.rest.index);
    dock.show();
  };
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
    <main
      className="fixed inset-0 z-40 bg-black text-white"
      data-reels-dock={LAYOUT_ON ? (dock.shown ? "shown" : "hidden") : undefined}
      // The chrome lifts above the shown dock by this much (the server renders it shown).
      style={
        LAYOUT_ON
          ? ({ [REELS_LIFT_VAR]: dock.shown ? REELS_DOCK : "0px" } as CSSProperties)
          : undefined
      }
    >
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
        <div className="flex items-center justify-between">
          <button
            ref={backRef}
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

      {/* Snap-scroll pager: the whole screen; each slide is one screen tall. */}
      <div
        ref={pagerRef}
        data-reels-pager
        className="w-full snap-y snap-mandatory overflow-y-auto overscroll-none"
        style={{ height: "100dvh" }}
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
              area={LAYOUT_ON ? slideArea(i, dock.rest) : "full-screen"}
              ease={eased === i && dock.rest.index === i}
            />
          ))
        )}
      </div>
      <div ref={dockRef} className="contents" onFocus={showDockForFocus}>
        <BottomNav dark solid={LAYOUT_ON} hidden={LAYOUT_ON && !dock.shown} />
      </div>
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
  post: given,
  muted,
  onToggleMute,
  priority,
  nextSrc,
  onActive,
  area,
  ease = false,
}: {
  post: FeedPost;
  muted: boolean;
  onToggleMute: () => void;
  priority: boolean;
  nextSrc?: string;
  onActive: () => void;
  /** Where this slide's reel is laid out: above the dock, or on the whole screen (dock.ts). */
  area: "above-dock" | "full-screen";
  /** The dock was shown over this reel at rest by keyboard focus: its area eases to the dock's. */
  ease?: boolean;
}) {
  // The caption as last edited here (Edit caption, create-v3 3.7).
  const post = usePatched(given);
  const recordView = useServerFn(recordPostView);
  const ref = useRef<HTMLElement>(null);
  const vref = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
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
  // The reel's shape (7.4): the stored size (0025, null while MEDIA_SHAPE_ENABLED is off), which is
  // the clip's own, so the slide has its layout at first paint; else the poster's size once it
  // loads; else 9:16. The video's metadata, once read, wins over both (storedShape.ts).
  const [posterRatio, setPosterRatio] = useState<number | null>(null);
  const [videoRatio, setVideoRatio] = useState<number | null>(null);
  const stored = useMemo(() => storedRatio(given), [given]);
  const ratio = videoRatio ?? stored ?? posterRatio;
  const [canFull, setCanFull] = useState(false);
  const [full, setFull] = useState(false);
  const fullRef = useRef(false);
  const src = post.trailer_url ?? undefined;
  const poster = post.cover_url || undefined;
  const posterIsVideo = !!poster && /\.(mp4|m4v|mov|webm)(\?|$)/i.test(poster);
  const shouldMountVideo = !!src && active;

  // Once the shape is known the media box takes it, contained in the area (the picture is drawn in
  // the same place before and after: the video and poster are object-contain either way).
  const framed = LAYOUT_ON && !commentsOpen && ratio !== null;
  const offerFull = LAYOUT_ON && offersFullscreen(ratio !== null && ratio >= REEL_WIDE, canFull);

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

  // The poster's size, read once (the video element shows the poster but doesn't tell its size),
  // unless the stored size already gave the shape.
  const hasStored = stored !== null;
  useEffect(() => {
    if (!LAYOUT_ON || !poster || posterIsVideo || hasStored || typeof Image === "undefined") return;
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
  }, [poster, posterIsVideo, hasStored]);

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

  // The area the reel is contained in: above the dock (it ends at the dock's top, safe area
  // included), the whole slide, or the 45dvh stage while comments are open.
  const areaBox: CSSProperties = {
    top: 0,
    left: 0,
    right: 0,
    bottom: LAYOUT_ON && !commentsOpen && area === "above-dock" ? REELS_DOCK_AREA : 0,
    containerType: "size",
  };
  const mediaBox: CSSProperties | undefined =
    framed && ratio !== null
      ? { aspectRatio: String(ratio), width: `min(100cqw, ${ratio} * 100cqh)` }
      : undefined;

  return (
    <section
      ref={ref}
      data-reel-area={LAYOUT_ON ? area : undefined}
      className="relative flex h-full w-full snap-start snap-always flex-col overflow-hidden bg-black"
      // Comments open: the panel ends above the shown dock, or at the screen's bottom.
      style={
        LAYOUT_ON && commentsOpen
          ? {
              paddingBottom: `calc(var(${REELS_LIFT_VAR}, 0px) + env(safe-area-inset-bottom, 0px))`,
            }
          : undefined
      }
    >
      {/* The stage: the column the reel lives in. It shrinks to the top 45dvh when comments open. */}
      <div
        className={cn(
          "relative w-full overflow-hidden bg-black transition-[height] duration-300 motion-reduce:transition-none",
          LAYOUT_ON && "mx-auto max-w-[480px]",
          commentsOpen ? "h-[45dvh] shrink-0" : "h-full",
        )}
      >
        <div
          data-reel-area-box
          className={cn(
            "absolute grid place-items-center",
            ease &&
              !commentsOpen &&
              "transition-[bottom] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none",
          )}
          style={areaBox}
        >
          <div
            ref={mediaRef}
            data-reel-media={framed ? "framed" : "fill"}
            className={framed ? "relative bg-black" : "absolute inset-0 bg-black"}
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
          {/* Over the picture, under the chrome: laid out for this area. */}
          {LAYOUT_ON && !commentsOpen && <ReelGradient ratio={ratio} />}
        </div>

        {active && canWarmNext && nextSrc && /\.m3u8(\?|$)/i.test(nextSrc) && (
          <link rel="prefetch" as="fetch" href={nextSrc} crossOrigin="anonymous" />
        )}

        {!commentsOpen && (
          // One chrome for every reel, your own included (reels-fix 4). Before REELS_LAYOUT
          // (`legacy`): the old offsets from the screen's bottom.
          <VideoSlideChrome
            legacy={!LAYOUT_ON}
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
          />
        )}

        {offerFull && !full && framed && (
          // A wide reel's Full screen, on the picture's lower right corner, 8 px in: clear of the
          // rail (left) and the caption's text (it keeps 64 px free on the right). Drawn in a copy
          // of the area and the picture's box after the chrome, so it comes after the creator and
          // the caption in reading and Tab order (SPEC 8) and sits exactly where it did.
          <div className="pointer-events-none absolute grid place-items-center" style={areaBox}>
            <div className="relative" style={mediaBox}>
              <button
                type="button"
                onClick={goFull}
                aria-label={t("reels.fullscreen.a11y")}
                title={t("reels.fullscreen")}
                {...{ [FULLSCREEN_BUTTON]: "" }}
                className={cn(ROUND, "absolute bottom-2 right-2 bg-black/50")}
              >
                <Maximize2 className="h-5 w-5" aria-hidden />
              </button>
            </div>
          </div>
        )}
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

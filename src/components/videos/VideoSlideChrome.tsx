// What sits with a reel on the Reels page (create-v3 1.5; the Videos tab renamed, owner 1 Nov 2026:
// a reel is stored posts.type 'Video'): the creator, like, comments, views, share, report, Subscribe,
// the handle, the caption and the paid label. One chrome for every reel, whatever its shape (owner,
// 1 Nov 2026: "It should be like the rest"; reels-fix/SPEC.md 4): a column at the bottom of the
// slide, the rail down the left and the caption block under it, lifted above the dock while it is
// shown (`--reels-lift`, a transform) and settled when it hides. The composer's full preview draws
// the same parts in `preview` mode (1.4 item 9), so a creator's Reels view can't drift from the real
// page: their own handle, the draft caption, the paid label as it will show, and the icons without
// counts or actions.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Flag, Heart, MessageCircle, MoreHorizontal, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { VideoPaidHandle, VideoPaidLabel } from "@/components/PaidLabel";
import { ReportSheet } from "@/components/report/ReportSheet";
import { FEED_FRAMES, POST_MENU } from "@/components/create/flags";
import { REELS_DOCK } from "@/components/reels/layout";
import { useMyInteractions, useInvalidateMyInteractions } from "@/hooks/use-my-interactions";
import { useSession } from "@/hooks/use-session";
import { formatCount } from "@/lib/creator-data";
import { toggleFollow } from "@/lib/creator-profile.functions";
import { noteAttention, SIGNAL } from "@/lib/feed-taste";
import type { PaidLabel } from "@/lib/paidLabel";
import { toggleLike, toggleSubscribe, type FeedPost } from "@/lib/posts.functions";
import { cn } from "@/lib/utils";
import { t } from "@/components/posts/copy";
import { displayTitle, kindLabel, postKindOf, postPath } from "@/lib/vocabulary";

/** Over media, white icons and the handle keep a soft shadow so they read on a bright frame. */
const ON_MEDIA = "drop-shadow-[0_1px_2px_rgb(0_0_0/0.8)]";
/** A focus ring that shows on black and over media. */
const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

type Metrics = { likes: number; comments: number; views: number };

/** The post as the chrome needs it: a published post, or the composer's draft. */
export type ChromePost = Pick<FeedPost, "id" | "type" | "title" | "creator">;

/**
 * Before REELS_LAYOUT (the pre-1 Nov rollback) only: the rail and the caption block's offsets from
 * the screen's bottom, under the 65 px dock: [caption, rail, rail while the caption is open].
 */
const LEGACY_SPOTS = { info: "bottom-20", rail: "bottom-52", railOpen: "bottom-[19rem]" } as const;

/** The post's name in Report and the paid label: its title as people read it, else "Reel by @handle". */
function reportName(post: ChromePost): string {
  return displayTitle(post) || `${kindLabel(postKindOf(post))} by @${post.creator.handle}`;
}

type Common = {
  /** The caption shown (feedCaption for a post, the draft's caption in preview). */
  caption: string;
  label: PaidLabel;
  /** The media's width over height, or null while unknown: where the legacy gradient starts. */
  ratio: number | null;
  /**
   * Before REELS_LAYOUT: the old offsets from the screen's bottom, with the gradient drawn here
   * across `width` (100vw by default). Nothing else reads them.
   */
  legacy?: boolean;
  width?: string;
};

type LiveProps = Common & {
  preview?: false;
  post: FeedPost;
  metrics: Metrics;
  onOpenComments: () => void;
  captionExpanded: boolean;
  onToggleCaption: () => void;
  /** Your own reel: "More" (Post options, v3a-2) in Report's place. Unset: nothing there. */
  onMore?: () => void;
};

type PreviewProps = Common & {
  preview: true;
  post: ChromePost;
  /** Shown muted when the draft has no caption ("Your caption"). */
  emptyCaption: string;
};

/**
 * The bottom gradient over a reel, under the chrome, in the box the reel is laid out in (the Reels
 * page's area, the composer's Reels view): the bottom half for a reel under 1:1 or of unknown shape;
 * from 1:1 it starts at the picture's lower edge (`50% + 50cqw / r` in the area's container), so a
 * wide picture is never darkened. `width` (legacy only): the box's width as CSS instead of `100cqw`.
 */
export function ReelGradient({ ratio, width }: { ratio: number | null; width?: string }) {
  const landscape = FEED_FRAMES && ratio !== null && ratio >= 1;
  const top = !landscape
    ? "50%"
    : width
      ? `min(calc(50% + ${width} / ${Number((2 * ratio).toFixed(4))}), 100%)`
      : `min(calc(50% + 50cqw / ${Number(ratio.toFixed(4))}), 100%)`;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] bg-gradient-to-t from-black via-black/70 to-transparent"
      style={{ top }}
    />
  );
}

/**
 * The chrome's column: from the slide's bottom (above the bottom safe area), lifted by
 * `--reels-lift` while the dock is shown, in the dock's time and easing (none with reduced motion).
 * Its room is the room it has with the dock shown, whichever state the dock is in (it never comes
 * within 8 px of the top bar while lifted), so when the dock moves the chrome only moves: nothing
 * in it is laid out again, on the slide at rest or on any other during a swipe. When it is short
 * the open caption gives way first, then the rail's gaps, then the rail's Views and avatar, then
 * the rail scrolls. The preview's area already ends at the dock's place.
 */
const COLUMN =
  "pointer-events-none absolute inset-x-0 z-20 flex flex-col items-stretch pb-4 text-white transition-transform duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none";
const COLUMN_LIVE = {
  bottom: "env(safe-area-inset-bottom, 0px)",
  transform: "translateY(calc(-1 * var(--reels-lift, 0px)))",
  maxHeight: `calc(100% - 4.5rem - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - ${REELS_DOCK} - 0.5rem)`,
} as const;
const COLUMN_PREVIEW = { bottom: 0, maxHeight: "calc(100% - 4.5rem - 0.5rem)" } as const;

/**
 * Behind the caption block and moving with it, for every reel: dark enough that the caption, the
 * mention, the paid label, Share and Report read over a white frame (reels-fix 4, measured).
 */
const CAPTION_SCRIM =
  "linear-gradient(to top, rgb(0 0 0 / 0.85), rgb(0 0 0 / 0.8) calc(100% - 3rem), transparent)";

export function VideoSlideChrome(props: LiveProps | PreviewProps) {
  if (props.legacy) return <LegacyChrome {...props} />;
  const { post, caption, label } = props;
  return (
    <div data-reel-chrome className={COLUMN} style={props.preview ? COLUMN_PREVIEW : COLUMN_LIVE}>
      {props.preview ? (
        <PreviewRail post={post} />
      ) : (
        <SlideRail
          post={props.post}
          metrics={props.metrics}
          onOpenComments={props.onOpenComments}
          onMore={props.onMore}
        />
      )}
      {/* At least 122 px tall, so the rail sits at the same height with or without Subscribe or a
            paid label; the caption grows upward when opened, pushing the rail up. Its 4 px top
            padding and the 6 px gap keep Subscribe's hit area clear of the rail. */}
      <div
        data-reel-caption
        className="pointer-events-auto relative mt-1.5 flex min-h-[7.625rem] shrink-[4] flex-col justify-end px-3 pr-16 pt-1"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -bottom-4 -top-12 -z-10"
          style={{ background: CAPTION_SCRIM }}
        />
        {!props.preview && (
          <div className="shrink-0">
            <SubscribeButton post={props.post} />
          </div>
        )}
        <p
          className={cn(
            "mt-2 shrink-0 text-sm font-semibold [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]",
            ON_MEDIA,
          )}
        >
          {props.preview ? (
            <VideoPaidHandle label={label} creator={post.creator} />
          ) : (
            <ProfileHandle post={props.post} label={label} />
          )}
        </p>
        {props.preview ? (
          <PreviewCaption body={caption} empty={props.emptyCaption} />
        ) : (
          <CaptionBlock
            body={caption}
            expanded={props.captionExpanded}
            onToggle={props.onToggleCaption}
          />
        )}
        <div className="shrink-0">
          <VideoPaidLabel
            label={label}
            creator={post.creator}
            postId={post.id}
            postName={reportName(post)}
            still={props.preview}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The handle opens the creator's profile, as the avatar does, so the profile stays one tap away
 * when the avatar gives way on a short screen. Named by what it shows (the handle, or the paid
 * partnership's pair).
 */
function ProfileHandle({ post, label }: { post: FeedPost; label: PaidLabel }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate({ to: "/c/$handle", params: { handle: post.creator.handle } })}
      className={cn(
        "relative rounded text-left before:absolute before:-inset-x-1 before:-top-1 before:bottom-0 before:content-['']",
        RING,
      )}
    >
      <VideoPaidHandle label={label} creator={post.creator} />
    </button>
  );
}

/** Before REELS_LAYOUT (the rollback): the old offsets from the screen's bottom and the gradient. */
function LegacyChrome(props: LiveProps | PreviewProps) {
  const { post, caption, label, ratio, width = "100vw" } = props;
  return (
    <>
      <ReelGradient ratio={ratio} width={width} />
      {props.preview ? (
        <PreviewRail post={post} legacySpot={LEGACY_SPOTS.rail} />
      ) : (
        <SlideRail
          post={props.post}
          metrics={props.metrics}
          onOpenComments={props.onOpenComments}
          onMore={props.onMore}
          legacySpot={props.captionExpanded ? LEGACY_SPOTS.railOpen : LEGACY_SPOTS.rail}
        />
      )}
      <div className={cn("absolute inset-x-0 z-20 px-3 pr-16 text-white", LEGACY_SPOTS.info)}>
        {!props.preview && <SubscribeButton post={props.post} />}
        <div className="mt-2">
          <p
            className={cn(
              "text-sm font-semibold [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]",
              ON_MEDIA,
            )}
          >
            <VideoPaidHandle label={label} creator={post.creator} />
          </p>
          {props.preview ? (
            <PreviewCaption body={caption} empty={props.emptyCaption} />
          ) : (
            <CaptionBlock
              body={caption}
              expanded={props.captionExpanded}
              onToggle={props.onToggleCaption}
            />
          )}
          <VideoPaidLabel
            label={label}
            creator={post.creator}
            postId={post.id}
            postName={reportName(post)}
            still={props.preview}
          />
        </div>
      </div>
    </>
  );
}

/** The draft's caption, its first 2 lines, or "Your caption" muted when there is none. */
function PreviewCaption({ body, empty }: { body: string; empty: string }) {
  const text = body.trim();
  return (
    <p
      className={cn(
        "mt-0.5 line-clamp-2 shrink-0 whitespace-pre-wrap text-xs [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]",
        text ? "text-white/95" : "text-white/60",
      )}
    >
      {text || empty}
    </p>
  );
}

/**
 * The rail: the column's top, on the left. Not a scroll box (so PageDown, PageUp, Home and End on
 * its buttons page the reels). When its items are taller than its room (large text on a short
 * phone), the items that are not actions give way, so Like, Comments, Share and Report (or More)
 * stay on screen (`data-fit`): 1, Views (a count); 2, the avatar and its follow "+" too (the handle
 * in the caption block still opens the profile). Only if the actions alone don't fit does it
 * scroll (`data-overflow`), and its items stay 48 px targets.
 */
const RAIL =
  "group/rail pointer-events-auto relative ml-0.5 flex min-h-0 shrink flex-col items-start self-start overflow-visible px-1.5 data-[overflow]:overflow-y-auto data-[overflow]:[scrollbar-width:none]";
/** Views and its gap: gone from fit 1. */
const FIT_VIEWS = "contents group-data-[fit=1]/rail:hidden group-data-[fit=2]/rail:hidden";
/** The avatar (with follow) and its gap: gone at fit 2. */
const FIT_AVATAR = "contents group-data-[fit=2]/rail:hidden";

/**
 * Picks the rail's fit for its room, from every item down (in the DOM, before paint): the first
 * level whose items fit, else the last, scrolling. Pure DOM, so React's render (fit 0, the
 * server's) is never re-rendered for it.
 */
function fitRail(el: HTMLElement): void {
  const over = () => el.scrollHeight - el.clientHeight > 1;
  let level = 0;
  el.dataset.fit = "0";
  while (level < 2 && over()) el.dataset.fit = String(++level);
  el.toggleAttribute("data-overflow", over());
}
/** Before REELS_LAYOUT: the rail at an offset from the screen's bottom. */
const LEGACY_RAIL =
  "absolute left-1 z-20 flex flex-col items-start gap-3 pl-1 transition-[bottom] duration-200";

/** The rail's 12 px gaps: they give way first when the column is short. */
function Gap() {
  return <span aria-hidden className="block h-3 min-h-0 shrink" />;
}

/**
 * The preview's rail: the same icons in the same places, without counts, follow or actions (the
 * creator's own reel: More where Report is, as the live rail has it).
 */
function PreviewRail({ post, legacySpot }: { post: ChromePost; legacySpot?: string }) {
  const icon = (node: ReactNode) => (
    <span className="flex shrink-0 flex-col items-center gap-0.5 text-white">
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>{node}</span>
      <span className="h-2.5" />
    </span>
  );
  if (legacySpot) {
    return (
      <div aria-hidden className={cn(LEGACY_RAIL, legacySpot)}>
        <Avatar post={post} />
        {icon(<Heart className="h-6 w-6" />)}
        {icon(<MessageCircle className="h-6 w-6" />)}
        {icon(<Eye className="h-6 w-6" />)}
        {icon(<KiteShareIcon className="h-6 w-6" />)}
      </div>
    );
  }
  return (
    <div aria-hidden data-reel-rail className={RAIL}>
      <span className="shrink-0">
        <Avatar post={post} />
      </span>
      <Gap />
      {icon(<Heart className="h-6 w-6" />)}
      <Gap />
      {icon(<MessageCircle className="h-6 w-6" />)}
      <Gap />
      {icon(<Eye className="h-6 w-6" />)}
      <Gap />
      {icon(<KiteShareIcon className="h-6 w-6" />)}
      {POST_MENU && (
        <>
          <Gap />
          {icon(<MoreHorizontal className="h-6 w-6" />)}
        </>
      )}
    </div>
  );
}

function Avatar({ post }: { post: ChromePost }) {
  return post.creator.avatar_url ? (
    <img
      src={post.creator.avatar_url}
      alt={post.creator.display_name}
      className="h-10 w-10 rounded-full object-cover ring-2 ring-white"
    />
  ) : (
    <span className="grid h-10 w-10 place-items-center rounded-full bg-surface-elevated text-xs font-bold ring-2 ring-white">
      {post.creator.display_name.charAt(0)}
    </span>
  );
}

/** What a live reel's buttons do: like, follow, share and report, signed in or sent to /auth. */
function useReelActions(post: FeedPost) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { likedPostIds, followingIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const qc = useQueryClient();

  const likeFn = useServerFn(toggleLike);
  const followFn = useServerFn(toggleFollow);

  const liked = likedPostIds.has(post.id);
  const following = followingIds.has(post.creator.id);
  const [reportOpen, setReportOpen] = useState(false);

  const requireAuth = (cb: () => void) => {
    if (!user) {
      toast("Sign in to continue");
      navigate({ to: "/auth" });
      return;
    }
    cb();
  };

  const likeMut = useMutation({
    mutationFn: () => likeFn({ data: { post_id: post.id } }),
    onSettled: () => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["posts", "watch"] });
      qc.invalidateQueries({ queryKey: ["posts", "home"] });
    },
  });

  const followMut = useMutation({
    mutationFn: () => followFn({ data: { creator_id: post.creator.id } }),
    onSettled: () => invalidate(),
  });

  const share = async () => {
    noteAttention(post, SIGNAL.share);
    const url = window.location.origin + postPath(post);
    try {
      if (navigator.share)
        await navigator.share({
          title: displayTitle(post),
          text: `Watch ${displayTitle(post)} on SokoSauti`,
          url,
        });
      else {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied");
      }
    } catch {
      // The share sheet was dismissed.
    }
  };

  return {
    liked,
    following,
    own: user?.id === post.creator.id,
    like: () =>
      requireAuth(() => {
        if (!liked) noteAttention(post, SIGNAL.like);
        likeMut.mutate();
      }),
    follow: () =>
      requireAuth(() => {
        noteAttention(post, SIGNAL.follow);
        followMut.mutate();
      }),
    openProfile: () => navigate({ to: "/c/$handle", params: { handle: post.creator.handle } }),
    share,
    reportOpen,
    setReportOpen,
  };
}

/** The Report sheet for a reel: the reel, or its creator's account. */
function ReelReport({ post, onClose }: { post: FeedPost; onClose: () => void }) {
  return (
    <ReportSheet
      subjects={[
        {
          type: "post",
          id: post.id,
          label: t("report.thisReel"),
          name: reportName(post),
        },
        {
          type: "profile",
          id: post.creator.id,
          label: `@${post.creator.handle}'s account`,
          name: post.creator.display_name,
        },
      ]}
      onClose={onClose}
    />
  );
}

/** The avatar with "+" to follow when you don't yet (a 16 px badge with a 40 px hit area). */
function CreatorAvatar({
  post,
  following,
  onOpen,
  onFollow,
}: {
  post: FeedPost;
  /** Already following, or it's your own reel: no "+". */
  following: boolean;
  onOpen: () => void;
  onFollow: () => void;
}) {
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`@${post.creator.handle}`}
        className={cn(
          "relative block rounded-full before:absolute before:-inset-1 before:content-['']",
          RING,
        )}
      >
        <Avatar post={post} />
      </button>
      {!following && (
        <button
          type="button"
          onClick={onFollow}
          aria-label={t("reels.follow.a11y", { handle: `@${post.creator.handle}` })}
          className="absolute -bottom-1.5 left-1/2 grid h-4 w-4 -translate-x-1/2 place-items-center rounded-full bg-primary text-[10px] leading-none text-primary-foreground ring-2 ring-black before:absolute before:-inset-3 before:content-['']"
        >
          +
        </button>
      )}
    </div>
  );
}

function SlideRail({
  post,
  metrics,
  onOpenComments,
  onMore,
  legacySpot,
}: {
  post: FeedPost;
  metrics: Metrics;
  onOpenComments: () => void;
  onMore?: () => void;
  /** Before REELS_LAYOUT: the old offset from the screen's bottom, and the old 12 px gaps. */
  legacySpot?: string;
}) {
  const a = useReelActions(post);
  const likes = formatCount(metrics.likes);
  const comments = formatCount(metrics.comments);
  const views = formatCount(metrics.views);
  const legacy = !!legacySpot;
  // Fit the rail to its room before the first paint, and again on the next frame whenever the
  // slide (the phone turned, the text grew), the column (the caption opened or closed) or the
  // rail's own items change size; the dock moving changes none of them. A scroll box only while
  // its actions overflow it (a 1 px scroll box would swallow PageDown, PageUp, Home and End
  // pressed on its buttons, and the reels would stop paging).
  const railRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = railRef.current;
    if (legacy || !el) return;
    fitRail(el);
    if (typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitRail(el));
    });
    const column = el.parentElement;
    for (const box of [el, column, column?.parentElement]) if (box) ro.observe(box);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [legacy]);
  const gap = legacy ? null : <Gap />;
  const last = !a.own || !!onMore;
  return (
    <div
      ref={railRef}
      data-reel-rail={legacy ? undefined : ""}
      className={legacy ? cn(LEGACY_RAIL, legacySpot) : RAIL}
    >
      {/* Avatar + follow */}
      <div className={legacy ? "contents" : FIT_AVATAR}>
        <CreatorAvatar
          post={post}
          following={a.following || a.own}
          onOpen={a.openProfile}
          onFollow={a.follow}
        />
        {gap}
      </div>
      {/* Spoken with their counts: "Like, 214", "Comments, 18", "1.8K views". */}
      <RailButton
        icon={<Heart className={`h-6 w-6 ${a.liked ? "fill-primary text-primary" : ""}`} />}
        label={likes}
        a11y={t(a.liked ? "reels.unlike.a11y" : "reels.like.a11y", { count: likes })}
        pressed={a.liked}
        onClick={a.like}
      />
      {gap}
      <RailButton
        icon={<MessageCircle className="h-6 w-6" />}
        label={comments}
        a11y={t("reels.comments.a11y", { count: comments })}
        onClick={onOpenComments}
      />
      <div className={legacy ? "contents" : FIT_VIEWS}>
        {gap}
        <RailStat
          icon={<Eye className="h-6 w-6" />}
          label={views}
          a11y={t("reels.views.a11y", { count: views })}
        />
      </div>
      {gap}
      <RailButton icon={<KiteShareIcon className="h-6 w-6" />} label="Share" onClick={a.share} />
      {last && gap}
      {!a.own ? (
        <RailButton
          icon={<Flag className="h-5 w-5" />}
          label="Report"
          onClick={() => a.setReportOpen(true)}
        />
      ) : onMore ? (
        <RailMore onClick={onMore} />
      ) : null}
      {a.reportOpen && <ReelReport post={post} onClose={() => a.setReportOpen(false)} />}
    </div>
  );
}

function SubscribeButton({ post }: { post: FeedPost }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { subscribedCreatorIds } = useMyInteractions();
  const invalidate = useInvalidateMyInteractions();
  const qc = useQueryClient();
  const subFn = useServerFn(toggleSubscribe);
  const subscribed = subscribedCreatorIds.has(post.creator.id);
  const requireAuth = (fn: () => void) => {
    if (!user) {
      navigate({ to: "/auth" });
      return;
    }
    fn();
  };
  const subMut = useMutation({
    mutationFn: () => subFn({ data: { creator_id: post.creator.id } }),
    onSuccess: () => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["videos-feed"] });
    },
  });
  // Subscribe is for reels (stored Video), and never to yourself.
  if (post.type !== "Video" || user?.id === post.creator.id) return null;
  return (
    // The pill keeps its look; its hit area reaches 10 px up (the caption block's top padding and
    // the 6 px gap keep it off the rail) and 4 px down (half the gap to the handle).
    <button
      type="button"
      onClick={() =>
        requireAuth(() => {
          if (!subscribed) noteAttention(post, SIGNAL.follow);
          subMut.mutate();
        })
      }
      className={cn(
        "relative rounded-full px-2.5 py-1 text-[10px] font-bold before:absolute before:-inset-x-1 before:-bottom-1 before:-top-2.5 before:content-['']",
        RING,
        subscribed ? "bg-white/20 text-white" : "bg-primary text-primary-foreground",
      )}
    >
      <span className="flex items-center gap-1">
        <Sparkles className="h-3 w-3" />
        {subscribed ? "Subscribed" : "Subscribe"}
      </span>
    </button>
  );
}

/** The owner's "More" in the Report slot (create-v3 3.1): Post options, a 48 px target. */
export function RailMore({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={t("rail.more.a11y")} className={RAIL_ITEM}>
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>
        <MoreHorizontal className="h-6 w-6" aria-hidden />
      </span>
      <span className="text-[10px] font-semibold leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
        {t("rail.more")}
      </span>
    </button>
  );
}

/** A rail item: a 48 px target, the icon on its disc over the label, the white focus ring. */
const RAIL_ITEM = cn(
  "-mx-1.5 flex min-h-12 min-w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl text-white",
  RING,
);
const RAIL_LABEL =
  "text-[10px] font-semibold leading-none tabular-nums [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]";

export function RailButton({
  icon,
  label,
  a11y,
  pressed,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  /** The spoken name, when the label alone doesn't say what the button does (a count). */
  a11y?: string;
  /** A toggle's state (Like). */
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={a11y}
      aria-pressed={pressed}
      className={RAIL_ITEM}
    >
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>{icon}</span>
      <span className={RAIL_LABEL}>{label}</span>
    </button>
  );
}

/** A count in the rail that is not an action (Views): drawn as a RailButton, read as one image. */
function RailStat({ icon, label, a11y }: { icon: ReactNode; label: string; a11y: string }) {
  return (
    <span role="img" aria-label={a11y} className={RAIL_ITEM}>
      <span aria-hidden className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>
        {icon}
      </span>
      <span aria-hidden className={RAIL_LABEL}>
        {label}
      </span>
    </span>
  );
}

/** Splits a caption on @handle mentions (letters, numbers, underscore, dot) into links. */
function Mentions({ body }: { body: string }) {
  const navigate = useNavigate();
  const parts = body.split(/(@[A-Za-z0-9_.]+)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (/^@[A-Za-z0-9_.]+$/.test(part)) {
          const handle = part.slice(1);
          return (
            <button
              key={i}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate({ to: "/c/$handle", params: { handle } });
              }}
              // Above "… more"'s hit area, which reaches up over the caption line.
              className="relative z-10 font-semibold text-primary hover:underline"
            >
              {part}
            </button>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function CaptionBlock({
  body,
  expanded,
  onToggle,
}: {
  body: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  // "more" when the line is really cut (measured), or by the old guess before layout.
  const [cut, setCut] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    setCut(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
  }, [body, expanded]);
  if (!body) return null;
  const isLong = expanded || (cut ?? (body.length > 60 || body.includes("\n")));
  return (
    // Open, it scrolls inside 128 px and gives way first (down to 2 lines) when the column is short.
    <div className={cn("mt-0.5 flex flex-col", expanded ? "min-h-0 shrink" : "shrink-0")}>
      <p
        ref={ref}
        className={`whitespace-pre-wrap text-xs text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)] ${
          expanded ? "max-h-32 min-h-8 shrink overflow-y-auto pr-1" : "line-clamp-1"
        }`}
      >
        <Mentions body={body} />
      </p>
      {isLong && (
        // Its hit area: 4 px down (to the paid label's top) and, while closed, up over the caption
        // line it opens (a mention there stays on top); open, 4 px up.
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          className={cn(
            "relative shrink-0 self-start rounded text-xs font-semibold text-white/80 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)] before:absolute before:-inset-x-2 before:-bottom-1 before:content-['']",
            expanded ? "before:-top-1" : "before:-top-4",
            RING,
          )}
        >
          {expanded ? "less" : "… more"}
        </button>
      )}
    </div>
  );
}

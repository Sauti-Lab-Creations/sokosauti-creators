// What sits with a reel on the Reels page (create-v3 1.5; the Videos tab renamed, owner 1 Nov 2026:
// a reel is stored posts.type 'Video'): the creator, like, comments, views, share, report, Subscribe,
// the handle, the caption and the paid label. Two layouts (reels-rename 7.3, `reelLayout`):
// "overlay" draws them over a tall reel, the rail down the left and the caption at the bottom, with
// a gradient; "stacked" draws them under a wide or square reel, on black, with the actions in one
// row. The composer's full preview draws the same parts in `preview` mode (1.4 item 9), so a
// creator's Reels view can't drift from the real page: their own handle, the draft caption, the
// paid label as it will show, and the icons without counts or actions.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Flag, Heart, Maximize2, MessageCircle, MoreHorizontal, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { VideoPaidHandle, VideoPaidLabel } from "@/components/PaidLabel";
import { ReportSheet } from "@/components/report/ReportSheet";
import { FEED_FRAMES } from "@/components/create/flags";
import { FULLSCREEN_BUTTON } from "@/components/reels/fullscreen";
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
 * Where the chrome sits (reels-rename 7.3). "overlay": over the media, measured from the stage's
 * bottom (the dock's top). "stacked": the info block, drawn in flow; the caller puts it under the
 * media. Unset: the pre-REELS_LAYOUT offsets, from the screen's bottom with the dock over it.
 */
export type ReelChrome = "overlay" | "stacked";

/** The rail and the caption block's offsets: [caption, rail, rail while the caption is open]. */
const SPOTS = {
  // Today's spacing, kept from the stage's bottom: 16, 144 and 240 px above the dock.
  overlay: { info: "bottom-4", rail: "bottom-36", railOpen: "bottom-60" },
  // Before REELS_LAYOUT: from the screen's bottom, under the 65 px dock.
  legacy: { info: "bottom-20", rail: "bottom-52", railOpen: "bottom-[19rem]" },
} as const;

/** The post's name in Report and the paid label: its title as people read it, else "Reel by @handle". */
function reportName(post: ChromePost): string {
  return displayTitle(post) || `${kindLabel(postKindOf(post))} by @${post.creator.handle}`;
}

type Common = {
  /** The caption shown (feedCaption for a post, the draft's caption in preview). */
  caption: string;
  label: PaidLabel;
  /** The media's width over height, or null while unknown: where the gradient starts. */
  ratio: number | null;
  /** The stage's width as CSS (100vw before REELS_LAYOUT; the column, or the preview's box). */
  width?: string;
  layout?: ReelChrome;
  /** A wide reel where the browser can go full screen: the actions end with Full screen. */
  onFullscreen?: () => void;
  /** Stacked: the tallest the open caption may be, so the block stays above the dock. */
  captionMax?: number;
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
 * The bottom gradient (overlay only): portrait media keeps the bottom half; landscape media starts
 * it at the band's lower edge, so it no longer darkens the lower part of the picture (videosBand).
 */
function Gradient({ ratio, width }: { ratio: number | null; width: string }) {
  const landscape = FEED_FRAMES && ratio !== null && ratio >= 1;
  if (!landscape) {
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black via-black/70 to-transparent" />
    );
  }
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/70 to-transparent"
      style={{ top: `min(calc(50% + ${width} / ${Number((2 * ratio).toFixed(4))}), 100%)` }}
    />
  );
}

export function VideoSlideChrome(props: LiveProps | PreviewProps) {
  if (props.layout === "stacked") return <StackedInfo {...props} />;
  const { post, caption, label, ratio, width = "100vw" } = props;
  const spots = props.layout === "overlay" ? SPOTS.overlay : SPOTS.legacy;
  return (
    <>
      <Gradient ratio={ratio} width={width} />
      {props.preview ? (
        <PreviewRail post={post} spot={spots.rail} wide={!!props.onFullscreen} />
      ) : (
        <SlideRail
          post={props.post}
          metrics={props.metrics}
          onOpenComments={props.onOpenComments}
          spot={props.captionExpanded ? spots.railOpen : spots.rail}
          onMore={props.onMore}
          onFullscreen={props.onFullscreen}
        />
      )}
      <div className={cn("absolute inset-x-0 z-20 px-3 pr-16 text-white", spots.info)}>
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
        "mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]",
        text ? "text-white/95" : "text-white/60",
      )}
    >
      {text || empty}
    </p>
  );
}

/** The rail's position: above the caption, higher while the caption is open. */
const RAIL =
  "absolute left-1 z-20 flex flex-col items-start gap-3 pl-1 transition-[bottom] duration-200";

/** The preview's rail: the same icons in the same places, without counts, follow or actions. */
function PreviewRail({ post, spot, wide }: { post: ChromePost; spot: string; wide: boolean }) {
  const icon = (node: ReactNode) => (
    <span className="flex flex-col items-center gap-0.5 text-white">
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>{node}</span>
      <span className="h-2.5" />
    </span>
  );
  return (
    <div aria-hidden className={cn(RAIL, spot)}>
      <Avatar post={post} />
      {icon(<Heart className="h-6 w-6" />)}
      {icon(<MessageCircle className="h-6 w-6" />)}
      {icon(<Eye className="h-6 w-6" />)}
      {icon(<KiteShareIcon className="h-6 w-6" />)}
      {wide && icon(<Maximize2 className="h-6 w-6" />)}
    </div>
  );
}

function Avatar({ post, small = false }: { post: ChromePost; small?: boolean }) {
  const size = small ? "h-9 w-9" : "h-10 w-10";
  return post.creator.avatar_url ? (
    <img
      src={post.creator.avatar_url}
      alt={post.creator.display_name}
      className={cn(size, "rounded-full object-cover ring-2 ring-white")}
    />
  ) : (
    <span
      className={cn(
        size,
        "grid place-items-center rounded-full bg-surface-elevated text-xs font-bold ring-2 ring-white",
      )}
    >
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
  small = false,
}: {
  post: FeedPost;
  /** Already following, or it's your own reel: no "+". */
  following: boolean;
  onOpen: () => void;
  onFollow: () => void;
  small?: boolean;
}) {
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`@${post.creator.handle}`}
        className={cn(
          "relative block rounded-full before:absolute before:content-['']",
          small ? "before:-inset-1.5" : "before:-inset-1",
          RING,
        )}
      >
        <Avatar post={post} small={small} />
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
  spot,
  onMore,
  onFullscreen,
}: {
  post: FeedPost;
  metrics: Metrics;
  onOpenComments: () => void;
  spot: string;
  onMore?: () => void;
  onFullscreen?: () => void;
}) {
  const a = useReelActions(post);
  const likes = formatCount(metrics.likes);
  const comments = formatCount(metrics.comments);
  const views = formatCount(metrics.views);
  return (
    <div className={cn(RAIL, spot)}>
      {/* Avatar + follow */}
      <CreatorAvatar
        post={post}
        following={a.following || a.own}
        onOpen={a.openProfile}
        onFollow={a.follow}
      />

      {/* The same spoken names as the stacked row: "Like, 214", "Comments, 18", "1.8K views". */}
      <RailButton
        icon={<Heart className={`h-6 w-6 ${a.liked ? "fill-primary text-primary" : ""}`} />}
        label={likes}
        a11y={t(a.liked ? "reels.unlike.a11y" : "reels.like.a11y", { count: likes })}
        pressed={a.liked}
        onClick={a.like}
      />
      <RailButton
        icon={<MessageCircle className="h-6 w-6" />}
        label={comments}
        a11y={t("reels.comments.a11y", { count: comments })}
        onClick={onOpenComments}
      />
      <RailStat
        icon={<Eye className="h-6 w-6" />}
        label={views}
        a11y={t("reels.views.a11y", { count: views })}
      />
      <RailButton icon={<KiteShareIcon className="h-6 w-6" />} label="Share" onClick={a.share} />
      {!a.own ? (
        <RailButton
          icon={<Flag className="h-5 w-5" />}
          label="Report"
          onClick={() => a.setReportOpen(true)}
        />
      ) : onMore ? (
        <RailMore onClick={onMore} />
      ) : null}
      {onFullscreen && (
        <RailButton
          icon={<Maximize2 className="h-6 w-6" />}
          label={t("reels.fullscreen")}
          a11y={t("reels.fullscreen.a11y")}
          fullscreen
          onClick={onFullscreen}
        />
      )}
      {a.reportOpen && <ReelReport post={post} onClose={() => a.setReportOpen(false)} />}
    </div>
  );
}

function SubscribeButton({ post, inRow = false }: { post: FeedPost; inRow?: boolean }) {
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
    <button
      onClick={() =>
        requireAuth(() => {
          if (!subscribed) noteAttention(post, SIGNAL.follow);
          subMut.mutate();
        })
      }
      className={cn(
        inRow
          ? `relative shrink-0 rounded-full px-3 py-1.5 text-xs font-bold before:absolute before:-inset-x-1 before:-inset-y-2.5 before:content-[''] ${RING}`
          : "rounded-full px-2.5 py-1 text-[10px] font-bold",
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
    <button
      type="button"
      onClick={onClick}
      aria-label={t("rail.more.a11y")}
      className="-mx-1.5 -my-1 flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 text-white"
    >
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>
        <MoreHorizontal className="h-6 w-6" aria-hidden />
      </span>
      <span className="text-[10px] font-semibold leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
        {t("rail.more")}
      </span>
    </button>
  );
}

/** A rail item: a 48 px target, the icon on its disc over the label. */
const RAIL_ITEM =
  "-mx-1.5 flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 text-white";
const RAIL_LABEL =
  "text-[10px] font-semibold leading-none tabular-nums [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]";

export function RailButton({
  icon,
  label,
  a11y,
  pressed,
  fullscreen,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  /** The spoken name, when the label alone doesn't say what the button does (a count). */
  a11y?: string;
  /** A toggle's state (Like), as the stacked row says it. */
  pressed?: boolean;
  /** The Full screen button: focus comes back to it after full screen (reels/fullscreen.ts). */
  fullscreen?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={a11y}
      aria-pressed={pressed}
      {...(fullscreen ? { [FULLSCREEN_BUTTON]: "" } : {})}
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

// ---- stacked (reels-rename 7.3): the info block under a wide or square reel ----

/** One action in the stacked row: a 48 px target, its count beside the icon. */
const ROW_ITEM = cn(
  "inline-flex h-12 min-w-12 shrink-0 items-center justify-center gap-1.5 rounded-full px-2 text-white active:bg-white/10",
  RING,
);
const ROW_ICON = "h-[22px] w-[22px]";
const ROW_COUNT = "text-xs font-semibold tabular-nums";

/**
 * Under the reel, left-aligned with a 16 px gutter: the creator row (36 px avatar, handle,
 * Subscribe), the caption (2 lines, "more"), the paid label, then the actions in one row (Like,
 * Comment, Views, Share, Report or More, and Full screen for a wide reel at the end). The budget is
 * REEL_INFO, 184 px.
 */
function StackedInfo(props: LiveProps | PreviewProps) {
  const { post, caption, label } = props;
  return (
    <div data-reel-info={props.preview ? "preview" : "live"} className="px-4 pt-2 text-white">
      <div className="flex h-10 items-center gap-2.5">
        {props.preview ? (
          <span aria-hidden className="shrink-0">
            <Avatar post={post} small />
          </span>
        ) : (
          <LiveCreator post={props.post} />
        )}
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">
          <VideoPaidHandle label={label} creator={post.creator} />
        </p>
        {!props.preview && <SubscribeButton post={props.post} inRow />}
      </div>
      {props.preview ? (
        <div className="mt-2">
          <p
            className={cn(
              "line-clamp-2 whitespace-pre-wrap text-[13px] leading-5",
              caption.trim() ? "text-white/95" : "text-white/60",
            )}
          >
            {caption.trim() || props.emptyCaption}
          </p>
        </div>
      ) : (
        <StackedCaption
          body={caption}
          expanded={props.captionExpanded}
          onToggle={props.onToggleCaption}
          max={props.captionMax}
        />
      )}
      {label && (
        // The pill brings its own 4 px above it: 4 + 24, the budget's paid-label line.
        <div className="flex">
          <VideoPaidLabel
            label={label}
            creator={post.creator}
            postId={post.id}
            postName={reportName(post)}
            still={props.preview}
          />
        </div>
      )}
      {props.preview ? (
        <PreviewRow wide={!!props.onFullscreen} />
      ) : (
        <ActionsRow
          post={props.post}
          metrics={props.metrics}
          onOpenComments={props.onOpenComments}
          onMore={props.onMore}
          onFullscreen={props.onFullscreen}
        />
      )}
    </div>
  );
}

function LiveCreator({ post }: { post: FeedPost }) {
  const a = useReelActions(post);
  return (
    <CreatorAvatar
      post={post}
      following={a.following || a.own}
      onOpen={a.openProfile}
      onFollow={a.follow}
      small
    />
  );
}

/** The stacked row of actions (the preview's has the icons only). */
function ActionsRow({
  post,
  metrics,
  onOpenComments,
  onMore,
  onFullscreen,
}: {
  post: FeedPost;
  metrics: Metrics;
  onOpenComments: () => void;
  onMore?: () => void;
  onFullscreen?: () => void;
}) {
  const a = useReelActions(post);
  const likes = formatCount(metrics.likes);
  const comments = formatCount(metrics.comments);
  const views = formatCount(metrics.views);
  return (
    <div
      data-reel-actions
      className="scrollbar-hide -mx-2 mt-2 flex h-14 items-center gap-0.5 overflow-x-auto"
    >
      <button
        type="button"
        onClick={a.like}
        aria-pressed={a.liked}
        aria-label={t(a.liked ? "reels.unlike.a11y" : "reels.like.a11y", { count: likes })}
        className={ROW_ITEM}
      >
        <Heart aria-hidden className={cn(ROW_ICON, a.liked && "fill-primary text-primary")} />
        <span className={ROW_COUNT}>{likes}</span>
      </button>
      <button
        type="button"
        onClick={onOpenComments}
        aria-label={t("reels.comments.a11y", { count: comments })}
        className={ROW_ITEM}
      >
        <MessageCircle aria-hidden className={ROW_ICON} />
        <span className={ROW_COUNT}>{comments}</span>
      </button>
      <span
        role="img"
        aria-label={t("reels.views.a11y", { count: views })}
        className={cn(ROW_ITEM, "active:bg-transparent")}
      >
        <Eye aria-hidden className={ROW_ICON} />
        <span aria-hidden className={ROW_COUNT}>
          {views}
        </span>
      </span>
      <button
        type="button"
        onClick={a.share}
        aria-label={t("reels.share.a11y")}
        className={ROW_ITEM}
      >
        <KiteShareIcon aria-hidden className={ROW_ICON} />
      </button>
      {!a.own ? (
        <button
          type="button"
          onClick={() => a.setReportOpen(true)}
          aria-label={t("reels.report.a11y")}
          data-reel-report
          className={ROW_ITEM}
        >
          <Flag aria-hidden className="h-5 w-5" />
        </button>
      ) : onMore ? (
        <button
          type="button"
          onClick={onMore}
          aria-label={t("rail.more.a11y")}
          className={ROW_ITEM}
        >
          <MoreHorizontal aria-hidden className={ROW_ICON} />
        </button>
      ) : null}
      {onFullscreen && (
        <button
          type="button"
          onClick={onFullscreen}
          aria-label={t("reels.fullscreen.a11y")}
          title={t("reels.fullscreen")}
          data-reel-fullscreen
          className={cn(ROW_ITEM, "ml-auto")}
        >
          <Maximize2 aria-hidden className={ROW_ICON} />
        </button>
      )}
      {a.reportOpen && <ReelReport post={post} onClose={() => a.setReportOpen(false)} />}
    </div>
  );
}

function PreviewRow({ wide }: { wide: boolean }) {
  const item = (node: ReactNode, end = false) => (
    <span
      className={cn("inline-flex h-12 min-w-12 items-center justify-center px-2", end && "ml-auto")}
    >
      {node}
    </span>
  );
  return (
    <div aria-hidden className="-mx-2 mt-2 flex h-14 items-center gap-0.5 text-white">
      {item(<Heart className={ROW_ICON} />)}
      {item(<MessageCircle className={ROW_ICON} />)}
      {item(<Eye className={ROW_ICON} />)}
      {item(<KiteShareIcon className={ROW_ICON} />)}
      {wide && item(<Maximize2 className={ROW_ICON} />, true)}
    </div>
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
              className="font-semibold text-primary hover:underline"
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

/**
 * The stacked caption: 2 lines, with "more" over the end of the second when there is more; open,
 * it scrolls within `max` px so the block never runs under the dock.
 */
function StackedCaption({
  body,
  expanded,
  onToggle,
  max,
}: {
  body: string;
  expanded: boolean;
  onToggle: () => void;
  max?: number;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    setLong(el.scrollHeight > el.clientHeight + 1);
  }, [body, expanded]);
  if (!body) return null;
  const toggle = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "relative text-[13px] font-semibold leading-5 text-white/70 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']",
        RING,
      )}
    >
      {expanded ? "less" : "more"}
    </button>
  );
  if (expanded) {
    return (
      <div className="mt-2">
        <p
          className="overflow-y-auto whitespace-pre-wrap pr-1 text-[13px] leading-5 text-white/95"
          style={{ maxHeight: Math.max(40, Math.min(128, max ?? 128)) }}
        >
          <Mentions body={body} />
        </p>
        {toggle}
      </div>
    );
  }
  return (
    <div className="relative mt-2">
      <p ref={ref} className="line-clamp-2 whitespace-pre-wrap text-[13px] leading-5 text-white/95">
        <Mentions body={body} />
      </p>
      {long && (
        <span className="absolute bottom-0 right-0 bg-gradient-to-l from-black from-60% to-transparent pl-8">
          {toggle}
        </span>
      )}
    </div>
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
    <div className="mt-0.5">
      <p
        ref={ref}
        className={`whitespace-pre-wrap text-xs text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)] ${
          expanded ? "max-h-32 overflow-y-auto pr-1" : "line-clamp-1"
        }`}
      >
        <Mentions body={body} />
      </p>
      {isLong && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          className="text-xs font-semibold text-white/80 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]"
        >
          {expanded ? "less" : "… more"}
        </button>
      )}
    </div>
  );
}

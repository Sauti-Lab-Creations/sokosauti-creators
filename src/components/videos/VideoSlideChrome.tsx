// What sits over a reel on the Reels page (create-v3 1.5; the Videos tab renamed, owner 1 Nov 2026:
// a reel is stored posts.type 'Video'): the bottom gradient, the rail (creator, like, comments,
// views, share, report), Subscribe, the handle row, the caption and the paid label. The composer's
// full preview draws the same parts in `preview` mode (1.4 item 9), so a creator's Reels view can't
// drift from the real page: their own handle, the draft caption, the paid label as it will show,
// and the rail's icons without counts or actions.
import { useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Flag, Heart, MessageCircle, MoreHorizontal, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { VideoPaidHandle, VideoPaidLabel } from "@/components/PaidLabel";
import { ReportSheet } from "@/components/report/ReportSheet";
import { FEED_FRAMES } from "@/components/create/flags";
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

type Metrics = { likes: number; comments: number; views: number };

/** The post as the chrome needs it: a published post, or the composer's draft. */
export type ChromePost = Pick<FeedPost, "id" | "type" | "title" | "creator">;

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
  /** The screen's width as CSS (100vw on /reels; the preview's own box in the composer). */
  width?: string;
};

type LiveProps = Common & {
  preview?: false;
  post: FeedPost;
  metrics: Metrics;
  onOpenComments: () => void;
  captionExpanded: boolean;
  onToggleCaption: () => void;
  /** An extra rail item in the Report slot (the owner's "More", v3a-2), or null. */
  more?: ReactNode;
};

type PreviewProps = Common & {
  preview: true;
  post: ChromePost;
  /** Shown muted when the draft has no caption ("Your caption"). */
  emptyCaption: string;
};

/**
 * The bottom gradient: portrait media keeps the bottom half; landscape media starts it at the
 * band's lower edge, so it no longer darkens the lower part of the picture (videosBand).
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
  const { post, caption, label, ratio, width = "100vw" } = props;
  return (
    <>
      <Gradient ratio={ratio} width={width} />
      {props.preview ? (
        <PreviewRail post={post} />
      ) : (
        <SlideRail
          post={props.post}
          metrics={props.metrics}
          onOpenComments={props.onOpenComments}
          captionExpanded={props.captionExpanded}
          more={props.more ?? null}
        />
      )}
      <div className="absolute inset-x-0 bottom-20 z-20 px-3 pr-16 text-white">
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
function PreviewRail({ post }: { post: ChromePost }) {
  const icon = (node: ReactNode) => (
    <span className="flex flex-col items-center gap-0.5 text-white">
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>{node}</span>
      <span className="h-2.5" />
    </span>
  );
  return (
    <div aria-hidden className={cn(RAIL, "bottom-52")}>
      <Avatar post={post} />
      {icon(<Heart className="h-6 w-6" />)}
      {icon(<MessageCircle className="h-6 w-6" />)}
      {icon(<Eye className="h-6 w-6" />)}
      {icon(<KiteShareIcon className="h-6 w-6" />)}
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

function SlideRail({
  post,
  metrics,
  onOpenComments,
  captionExpanded,
  more,
}: {
  post: FeedPost;
  metrics: Metrics;
  onOpenComments: () => void;
  captionExpanded: boolean;
  more: ReactNode;
}) {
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

  const onShare = async () => {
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

  return (
    <div className={cn(RAIL, captionExpanded ? "bottom-[19rem]" : "bottom-52")}>
      {/* Avatar + follow */}
      <div className="relative">
        <button
          onClick={() => navigate({ to: "/c/$handle", params: { handle: post.creator.handle } })}
          className="block"
        >
          <Avatar post={post} />
        </button>
        {!following && (
          <button
            onClick={() =>
              requireAuth(() => {
                noteAttention(post, SIGNAL.follow);
                followMut.mutate();
              })
            }
            aria-label="Follow"
            className="absolute -bottom-1.5 left-1/2 grid h-4 w-4 -translate-x-1/2 place-items-center rounded-full bg-primary text-[10px] leading-none text-primary-foreground ring-2 ring-black"
          >
            +
          </button>
        )}
      </div>

      <RailButton
        icon={<Heart className={`h-6 w-6 ${liked ? "fill-primary text-primary" : ""}`} />}
        label={formatCount(metrics.likes)}
        onClick={() =>
          requireAuth(() => {
            if (!liked) noteAttention(post, SIGNAL.like);
            likeMut.mutate();
          })
        }
      />
      <RailButton
        icon={<MessageCircle className="h-6 w-6" />}
        label={formatCount(metrics.comments)}
        onClick={onOpenComments}
      />
      <RailButton
        icon={<Eye className="h-6 w-6" />}
        label={formatCount(metrics.views)}
        onClick={() => {}}
      />
      <RailButton icon={<KiteShareIcon className="h-6 w-6" />} label="Share" onClick={onShare} />
      {user?.id !== post.creator.id ? (
        <RailButton
          icon={<Flag className="h-5 w-5" />}
          label="Report"
          onClick={() => setReportOpen(true)}
        />
      ) : (
        more
      )}
      {reportOpen && (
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
          onClose={() => setReportOpen(false)}
        />
      )}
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
  if (post.type !== "Video") return null;
  return (
    <button
      onClick={() =>
        requireAuth(() => {
          if (!subscribed) noteAttention(post, SIGNAL.follow);
          subMut.mutate();
        })
      }
      className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
        subscribed ? "bg-white/20 text-white" : "bg-primary text-primary-foreground"
      }`}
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

export function RailButton({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-0.5 text-white">
      <span className={cn("grid h-9 w-9 place-items-center", ON_MEDIA)}>{icon}</span>
      <span className="text-[10px] font-semibold leading-none tabular-nums [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
        {label}
      </span>
    </button>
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
  const navigate = useNavigate();
  if (!body) return null;
  const isLong = body.length > 60 || body.includes("\n");
  // Split on @handle mentions (letters, numbers, underscore, dot)
  const parts = body.split(/(@[A-Za-z0-9_.]+)/g);
  return (
    <div className="mt-0.5">
      <p
        className={`whitespace-pre-wrap text-xs text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)] ${
          expanded ? "max-h-32 overflow-y-auto pr-1" : "line-clamp-1"
        }`}
      >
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

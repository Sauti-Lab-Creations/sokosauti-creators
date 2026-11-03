// One profile grid tile (create-v3 1.5), for /account and /c/$handle: the post's cover at 4:5 (the
// same centred crop Home shows; square without GRID_45), a 2× thumbnail rather than the full-size
// cover, the kind's badge top-right (and a video's or a reel's length bottom-right once migration
// 0025 stores it), the paid chip top-left, and one button that opens the post sheet. For the owner
// a 500 ms press opens Post options when the page gives it (`onOptions`).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Clapperboard, Layers, Loader2, Play } from "lucide-react";
import { FOCUS } from "@/components/collab/ui";
import { showSnack } from "@/components/create/snackStore";
import { PostDetailSheet } from "@/components/PostDetailSheet";
import { TilePaidChip } from "@/components/PaidLabel";
import { haptic } from "@/lib/android/haptics";
import { tileFrame, tileSize } from "@/lib/media/frames";
import { saveData, thumb } from "@/lib/media/thumb";
import { labelOf } from "@/lib/paidLabel";
import { getPostById, type FeedPost } from "@/lib/posts.functions";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { swallowRelease } from "./holdRelease";
import { tileA11y, tileLength, type TilePost } from "./tileLabels";

export type { TilePost };

/** A press held this long on the owner's tile opens Post options. */
export const TILE_LONG_PRESS_MS = 500;
/** Moving this far before then makes the press a scroll. */
const SLOP_PX = 8;

const BADGE = "h-4 w-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]";

/**
 * The kind's badge, top-right (src/lib/vocabulary.ts KIND_ICON): a carousel's layers, a video's
 * filled play (stored Reel, on Home), a reel's clapperboard (stored Video, in the Reels tab).
 */
function KindBadge({ post }: { post: TilePost }) {
  const icon =
    post.type === "Reel" ? (
      <Play className={cn(BADGE, "fill-white")} />
    ) : post.type === "Video" ? (
      <Clapperboard className={BADGE} />
    ) : (post.slideCount ?? 0) > 1 ? (
      <Layers className={BADGE} />
    ) : null;
  if (!icon) return null;
  return (
    <span aria-hidden className="pointer-events-none absolute right-1.5 top-1.5">
      {icon}
    </span>
  );
}

export function PostTile({
  post,
  onOptions,
  action,
}: {
  post: TilePost;
  /** The owner's Post options: a 500 ms press opens them (and the tile says so to TalkBack). */
  onOptions?: (post: TilePost) => void;
  /** Phase 1b's delete button, drawn bottom-right: only with POST_MENU off (the rollback). */
  action?: ReactNode;
}) {
  const getFn = useServerFn(getPostById);
  const [openPost, setOpenPost] = useState<FeedPost | null>(null);
  const [opening, setOpening] = useState(false);
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  // A 2× thumbnail of the tile (1× on Save-Data), never the full-size cover. The width is read
  // once; the URL follows the cover (a re-signed link after the grid refetches).
  const [tileW] = useState(() => {
    const vw = typeof window === "undefined" ? 390 : window.innerWidth;
    return tileSize(vw).w * (saveData() ? 1 : 2);
  });
  const src = useMemo(() => thumb(post.cover_url, tileW), [post.cover_url, tileW]);
  // A video's or a reel's length, bottom-right, once migration 0025 stores it (MEDIA_SHAPE_ENABLED).
  const length = tileLength(post);

  const open = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const p = await getFn({ data: { id: post.id } });
      if (p) setOpenPost(p);
      else showSnack(t("home.postGone"));
    } catch {
      showSnack(t("tile.openFailed"));
    } finally {
      setOpening(false);
    }
  };

  const endPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };

  return (
    <div className="relative">
      <button
        type="button"
        data-post-id={post.id}
        aria-label={tileA11y(post)}
        aria-description={onOptions ? t("tile.hint") : undefined}
        onClick={() => void open()}
        onPointerDown={(e) => {
          if (!onOptions || !e.isPrimary) return;
          endPress();
          const button = e.currentTarget;
          const id = e.pointerId;
          const timer = setTimeout(() => {
            press.current = null;
            // The sheet opens under the finger: its release lands nowhere, the next tap opens.
            swallowRelease(window, id);
            haptic("tick");
            // Focus comes back here when the sheets close.
            button.focus({ preventScroll: true });
            onOptions(post);
          }, TILE_LONG_PRESS_MS);
          press.current = { id, x: e.clientX, y: e.clientY, timer };
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (
            p &&
            p.id === e.pointerId &&
            Math.hypot(e.clientX - p.x, e.clientY - p.y) >= SLOP_PX
          ) {
            endPress();
          }
        }}
        onPointerUp={endPress}
        onPointerCancel={endPress}
        onContextMenu={(e) => e.preventDefault()}
        className={cn(
          "group relative block w-full select-none overflow-hidden bg-surface [-webkit-touch-callout:none] active:scale-[0.98] motion-reduce:active:scale-100",
          FOCUS,
        )}
        style={{ aspectRatio: `${tileFrame().ratio}` }}
      >
        {src && (
          <img
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="h-full w-full object-cover object-center"
          />
        )}
        <TilePaidChip label={labelOf(post)} />
        <KindBadge post={post} />
        {length && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute bottom-1.5 text-[12px] font-semibold leading-4 tabular-nums text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.8)]",
              // The POST_MENU-off rollback draws its delete button bottom-right.
              action ? "left-1.5" : "right-1.5",
            )}
          >
            {length}
          </span>
        )}
        {opening && (
          <span className="absolute inset-0 grid place-items-center bg-background/60">
            <Loader2 className="h-4 w-4 animate-spin text-foreground" />
          </span>
        )}
      </button>
      {action && <div className="absolute bottom-1 right-1">{action}</div>}
      {openPost && <PostDetailSheet post={openPost} onClose={() => setOpenPost(null)} />}
    </div>
  );
}

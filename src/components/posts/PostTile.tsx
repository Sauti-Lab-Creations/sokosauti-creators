// One profile grid tile (create-v3 1.5), for /account and /c/$handle: the post's cover at 4:5 (the
// same centred crop Home shows; square without GRID_45), a 2× thumbnail rather than the full-size
// cover, the kind's badge top-right, the paid chip top-left, and one button that opens the post
// sheet. For the owner a 500 ms press opens Post options when the page gives it (`onOptions`).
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
import { labelOf, type PaidLabel } from "@/lib/paidLabel";
import { getPostById, type FeedPost } from "@/lib/posts.functions";
import { cn } from "@/lib/utils";
import { t } from "./copy";

/** A press held this long on the owner's tile opens Post options. */
export const TILE_LONG_PRESS_MS = 500;
/** Moving this far before then makes the press a scroll. */
const SLOP_PX = 8;

/** What a tile needs of a post (MyPost, or a public profile's posts_list row). */
export type TilePost = {
  id: string;
  type: string;
  title: string;
  cover_url: string;
  created_at: string;
  collab_brand: string | null;
  paid?: PaidLabel;
  /** A carousel's photo count (absent from an older server: no badge). */
  slideCount?: number;
};

/** The tile's kind word: Photo, Post (a carousel or Write), Reel or Video. */
export function tileKind(post: Pick<TilePost, "type" | "slideCount">): string {
  if (post.type === "Reel" || post.type === "Video") return post.type;
  if (post.type === "Write" || (post.slideCount ?? 0) > 1) return "Post";
  return "Photo";
}

/** "3 Nov", the tile's date. */
export function tileDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** The tile's spoken name: "Reel, 3 Nov, paid partnership. Open". */
export function tileA11y(post: TilePost): string {
  const label = labelOf(post);
  return t("tile.a11y", {
    kind: tileKind(post),
    date: tileDate(post.created_at),
    paid: label?.kind === "booked" ? t("tile.paid") : "",
  });
}

const BADGE = "h-4 w-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.6)]";

/** The kind's badge, top-right: a carousel's layers, a Reel's clapperboard, a Video's play. */
function KindBadge({ post }: { post: TilePost }) {
  const icon =
    post.type === "Video" ? (
      <Play className={cn(BADGE, "fill-white")} />
    ) : post.type === "Reel" ? (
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
  const swallowClick = useRef(false);
  useEffect(() => () => clearTimeout(press.current?.timer), []);

  // A 2× thumbnail of the tile (1× on Save-Data), never the full-size cover. The width is read
  // once; the URL follows the cover (a re-signed link after the grid refetches).
  const [tileW] = useState(() => {
    const vw = typeof window === "undefined" ? 390 : window.innerWidth;
    return tileSize(vw).w * (saveData() ? 1 : 2);
  });
  const src = useMemo(() => thumb(post.cover_url, tileW), [post.cover_url, tileW]);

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
        onClick={() => {
          if (swallowClick.current) {
            swallowClick.current = false;
            return;
          }
          void open();
        }}
        onPointerDown={(e) => {
          if (!onOptions || !e.isPrimary) return;
          endPress();
          const button = e.currentTarget;
          const timer = setTimeout(() => {
            press.current = null;
            swallowClick.current = true;
            haptic("tick");
            // Focus comes back here when the sheets close.
            button.focus({ preventScroll: true });
            onOptions(post);
          }, TILE_LONG_PRESS_MS);
          press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, timer };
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

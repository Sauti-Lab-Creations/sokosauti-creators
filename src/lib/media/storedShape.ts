// A post's stored media size and length (migration 0025), when MEDIA_SHAPE_ENABLED and the server
// sent them: Home's card (firstPaintRatio's `stored`), the post sheet and the Reels tab's slide
// size their box from it before the media loads (create-v3 1.5; reels-rename 5.3 and 7.4), and a
// video's or a reel's grid tile shows its length. Without it every surface measures on load, as
// before; a measured size always wins over the stored one.
import { MEDIA_SHAPE_ENABLED } from "@/components/create/flags";

type Shaped = {
  media_width?: number | null;
  media_height?: number | null;
  duration_ms?: number | null;
};

/** The stored pixel size, or null (flag off, an older post, or a bad value). */
export function storedSize(post: Shaped | null | undefined): { w: number; h: number } | null {
  if (!MEDIA_SHAPE_ENABLED || !post) return null;
  const w = post.media_width;
  const h = post.media_height;
  return typeof w === "number" && typeof h === "number" && w > 0 && h > 0 ? { w, h } : null;
}

/** The stored width over height, or null. */
export function storedRatio(post: Shaped | null | undefined): number | null {
  const s = storedSize(post);
  return s ? s.w / s.h : null;
}

/** The stored length in seconds, or null (flag off, a photo, an older post). */
export function storedSeconds(post: Shaped | null | undefined): number | null {
  if (!MEDIA_SHAPE_ENABLED || !post) return null;
  const ms = post.duration_ms;
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms / 1000 : null;
}

/** Whether the post's caption was edited (Edit caption) and the "Edited" mark shows. */
export function captionEdited(
  post: { caption_edited_at?: string | null } | null | undefined,
): boolean {
  return MEDIA_SHAPE_ENABLED && !!post?.caption_edited_at;
}

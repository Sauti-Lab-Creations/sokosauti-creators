// What a profile grid tile is called (create-v3 1.5): its kind word, its date and its spoken name.
// Kept apart from PostTile.tsx so that file exports components only.
import { formatDuration } from "@/components/create/copy";
import { storedSeconds } from "@/lib/media/storedShape";
import { labelOf, type PaidLabel } from "@/lib/paidLabel";
import { kindLabel, postKindOf } from "@/lib/vocabulary";
import { t } from "./copy";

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
  /** MyPost's stored caption (Post options' header, Edit caption); a public profile's has none. */
  caption?: string;
  /** A Reel's or Video's length in ms (migration 0025, while MEDIA_SHAPE_ENABLED). */
  duration_ms?: number | null;
};

/**
 * The tile's kind word (src/lib/vocabulary.ts): Photo, Post (a carousel or Write), Video (stored
 * Reel, on Home) or Reel (stored Video, in the Reels tab).
 */
export function tileKind(post: Pick<TilePost, "type" | "slideCount">): string {
  return kindLabel(postKindOf(post));
}

/** "3 Nov", the tile's date. */
export function tileDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** The tile's spoken name: "Video, 3 Nov, paid partnership. Open". */
export function tileA11y(post: TilePost): string {
  const label = labelOf(post);
  return t("tile.a11y", {
    kind: tileKind(post),
    date: tileDate(post.created_at),
    paid: label?.kind === "booked" ? t("tile.paid") : "",
  });
}

/**
 * A video's or a reel's tile length badge, "12:04" (create-v3 1.5; reels-rename 13.6: both video
 * kinds, stored Reel and Video, since either may be any length), from the stored duration_ms
 * (migration 0025, MEDIA_SHAPE_ENABLED); null for a photo or a post, or when the length isn't
 * stored.
 */
export function tileLength(post: Pick<TilePost, "type" | "duration_ms">): string | null {
  if (post.type !== "Video" && post.type !== "Reel") return null;
  const seconds = storedSeconds(post);
  return seconds === null ? null : formatDuration(seconds);
}

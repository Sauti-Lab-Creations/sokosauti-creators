// What a profile grid tile is called (create-v3 1.5): its kind word, its date and its spoken name.
// Kept apart from PostTile.tsx so that file exports components only.
import { labelOf, type PaidLabel } from "@/lib/paidLabel";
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

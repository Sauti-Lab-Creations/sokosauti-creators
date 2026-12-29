// The Reels tab's posts (stored posts.type 'Video'), ranked for this viewer. Its own module so the
// route's loader and the page share it and the page file exports components only. The query key
// and server scope stay "watch" (internal names, unchanged by the 1 Nov 2026 rename).
import { queryOptions } from "@tanstack/react-query";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { tastePayload } from "@/lib/feed-taste";
import { listPosts, type FeedPost } from "@/lib/posts.functions";

export const watchQuery = queryOptions({
  queryKey: ["posts", "watch"],
  queryFn: async (): Promise<{ posts: FeedPost[]; unavailable: boolean }> => {
    try {
      const posts = await listPosts({
        data: { scope: "watch", taste: tastePayload(getAnonViewerKey()) },
      });
      return { posts, unavailable: false };
    } catch (error) {
      console.error("listPosts(watch) failed", error);
      return { posts: [], unavailable: true };
    }
  },
  retry: false,
  // Re-rank for this viewer on every visit; usePersonalFeed keeps the slides
  // already reached in place, so a refresh never yanks the current reel.
  staleTime: 30_000,
  refetchOnMount: "always",
});

// The text a feed shows under a post: its caption, and nothing when it has none. The title is
// hidden: the composer makes it from the caption's first line or as "Reel by Amina Wanjiru", for
// the detail sheet, sharing and search, so showing it in the feed would repeat the caption or put a
// made-up line under a post. A Write post is the exception: its title is its text.

export function feedCaption(post: {
  type: string;
  caption?: string | null;
  title?: string | null;
}): string {
  const caption = post.caption?.trim() ?? "";
  if (caption) return caption;
  return post.type === "Write" ? (post.title ?? "") : "";
}

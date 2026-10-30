// Every string the post surfaces show around a published post (create-v3 spec 8.3): the profile
// grid's tiles, Home's "Full" chip and deep link, and the Videos page. Keys follow the spec; `{name}`
// marks a variable, filled by `t(key, vars)`. English first; Swahili follows the P1.5 translator
// pass (tests/create/copy.test.ts checks every `t("...")` against this file).
import { fill, type CopyVars } from "@/components/create/copy";

const en = {
  // Profile grid (1.5)
  "tile.a11y": "{kind}, {date}{paid}. Open",
  "tile.paid": ", paid partnership",
  "tile.hint": "Touch and hold for options",
  "tile.openFailed": "Couldn't open this post. Check your connection and try again.",
  "grid.empty.title": "Your posts will show here",
  "grid.empty.cta": "Create a post",

  // Home card (1.5)
  "card.full": "Full",
  "card.full.a11y": "Open the full reel",
  "home.postGone": "This post isn't available.",

  // Videos (1.5)
  "videos.h1": "Videos",
} as const;

export type PostsCopyKey = keyof typeof en;

export const postsCopy: {
  en: Record<PostsCopyKey, string>;
  sw?: Partial<Record<PostsCopyKey, string>>;
} = { en };

/** The English string for `key`, with its placeholders filled. */
export function t(key: PostsCopyKey, vars?: CopyVars): string {
  return fill(postsCopy.en[key], vars);
}

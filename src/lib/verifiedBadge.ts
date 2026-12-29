// The verification badge is Premium's, for a creator and a brand alike (owner, 2 Nov 2026: the
// Premium benefits say "Verification badge", and Free says it switches off). `profiles.verified`
// stays true after Premium ends (migration 0010's `apply_premium_to_profile` only clears
// `is_premium`), so every surface shows the badge only while BOTH are true: the profile, chats and
// stories checked both already; the post sheet, comments, search, the paid-partnership byline and
// your own profile read `verified` from server reads that now apply this rule
// (src/lib/posts.functions.ts) or call it themselves.

/** The badge's spoken name per account kind; a surface that doesn't know the kind says "Verified". */
export const BADGE_TITLE = {
  creator: "Verified creator",
  brand: "Verified brand",
  unknown: "Verified",
} as const;

export interface BadgeFlags {
  verified?: boolean | null;
  is_premium?: boolean | null;
}

/** True only while the account is verified and on Premium. */
export function showsVerifiedBadge(p: BadgeFlags | null | undefined): boolean {
  return !!p?.verified && !!p?.is_premium;
}

/** A profile as the post, comment and search readers select it (`...,verified,is_premium`). */
export interface BadgeProfile extends BadgeFlags {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}

/**
 * The profile as those readers return it: `verified` becomes the badge rule and `is_premium` is
 * dropped, so the shape the pages read is the same as before.
 */
export function withBadge(p: BadgeProfile): {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  verified: boolean;
} {
  return {
    id: p.id,
    handle: p.handle,
    display_name: p.display_name,
    avatar_url: p.avatar_url,
    verified: showsVerifiedBadge(p),
  };
}

/** A post's creator for the feed: the badge rule applied, or the placeholder when the join is empty. */
export function badgeCreator(p: BadgeProfile | null | undefined): ReturnType<typeof withBadge> {
  return p
    ? withBadge(p)
    : { id: "", handle: "creator", display_name: "Creator", avatar_url: null, verified: false };
}

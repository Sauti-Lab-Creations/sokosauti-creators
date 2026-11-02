// What a creator's profile needs before Premium starts: Premium lists the
// creator in the SokoSauti creator directory, and these are the fields that
// listing shows and filters on (photo on the card, niche and region in the
// filters and search, bio on the profile page, city and languages on the
// card and profile). One rule for the Paystack gate, the billing page and
// Settings. Pure data only (no React, no server imports), so both runtimes and
// the unit tests read it.

import type { AccountKind } from "@/lib/account-kind";
import { renewsPremium } from "./plan-lifecycle";

/** The bio must say something about the creator; shorter reads as empty on the profile page. */
export const BIO_MIN_CHARS = 30;

/** The profiles fields the check reads. */
export interface ListingProfile {
  display_name?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  niche?: string | null;
  region?: string | null;
  city?: string | null;
  languages?: readonly string[] | null;
}

/** The profiles columns the check reads; every caller selects exactly these. */
export const LISTING_PROFILE_COLUMNS = [
  "display_name",
  "avatar_url",
  "bio",
  "niche",
  "region",
  "city",
  "languages",
] as const satisfies readonly (keyof ListingProfile)[];

export const LISTING_PROFILE_SELECT = LISTING_PROFILE_COLUMNS.join(",");

export type ListingGapKey =
  "avatar" | "display_name" | "bio" | "niche" | "region" | "city" | "languages";

export interface ListingGap {
  key: ListingGapKey;
  /** For a checklist: "Profile photo". */
  label: string;
  /** The Settings section that edits it (an element id on /settings). */
  anchor: "photo" | "profile";
}

/** In the order Settings shows them: photo first, then the profile form. */
const GAPS: Record<ListingGapKey, ListingGap> = {
  avatar: { key: "avatar", label: "Profile photo", anchor: "photo" },
  display_name: { key: "display_name", label: "Display name", anchor: "profile" },
  bio: { key: "bio", label: `Bio (at least ${BIO_MIN_CHARS} characters)`, anchor: "profile" },
  niche: { key: "niche", label: "Niche", anchor: "profile" },
  region: { key: "region", label: "Region / country", anchor: "profile" },
  city: { key: "city", label: "City", anchor: "profile" },
  languages: { key: "languages", label: "At least one language", anchor: "profile" },
};

const filled = (v: string | null | undefined): boolean =>
  typeof v === "string" && v.trim().length > 0;

/** What the profile still lacks for a directory listing, in Settings order; empty when ready. */
export function listingGaps(profile: ListingProfile | null | undefined): ListingGap[] {
  const p = profile ?? {};
  const missing: ListingGapKey[] = [];
  if (!filled(p.avatar_url)) missing.push("avatar");
  if (!filled(p.display_name)) missing.push("display_name");
  if ((p.bio ?? "").trim().length < BIO_MIN_CHARS) missing.push("bio");
  if (!filled(p.niche)) missing.push("niche");
  if (!filled(p.region)) missing.push("region");
  if (!filled(p.city)) missing.push("city");
  if (!(p.languages ?? []).some((l) => filled(l))) missing.push("languages");
  return missing.map((key) => GAPS[key]);
}

/**
 * The gaps that block a payment: none for a renewal (Premium now, or ended
 * within the notice window), so a creator is never refused a renewal over a
 * field added after they joined; the profile's gaps for a new Premium. None
 * for a brand account: a brand is never listed in the Creator Directory
 * (src/lib/directory.server.ts), so its Premium needs no listing fields.
 */
export function premiumStartGaps(
  row: Parameters<typeof renewsPremium>[0],
  profile: ListingProfile | null | undefined,
  now: Date,
  kind: AccountKind = "creator",
): ListingGap[] {
  if (kind === "brand") return [];
  return renewsPremium(row, now) ? [] : listingGaps(profile);
}

/** What the profile lacks for a directory listing; nothing for a brand, which is never listed. */
export function listingGapsFor(
  profile: ListingProfile | null | undefined,
  kind: AccountKind,
): ListingGap[] {
  return kind === "brand" ? [] : listingGaps(profile);
}

/** The gaps as a phrase for a sentence: "profile photo, city". */
export function listingGapsText(gaps: readonly ListingGap[]): string {
  return gaps.map((g) => g.label.charAt(0).toLowerCase() + g.label.slice(1)).join(", ");
}

/** "Complete your directory profile in Settings first: profile photo, city." */
export function listingGapsMessage(gaps: readonly ListingGap[]): string {
  return `Complete your directory profile in Settings first: ${listingGapsText(gaps)}.`;
}

/**
 * The gaps for a note on /settings, saying where each is fixed: the photo is
 * the avatar tile at the top of the page, not a field of the Profile form.
 * "profile photo, city. Tap your photo at the top of this page to add one; the
 * rest is in the Profile section."
 */
export function settingsGapsHint(gaps: readonly ListingGap[]): string {
  const photo = gaps.some((g) => g.anchor === "photo");
  const form = gaps.some((g) => g.anchor === "profile");
  const where =
    photo && form
      ? "Tap your photo at the top of this page to add one; the rest is in the Profile section."
      : photo
        ? "Tap your photo at the top of this page to add one."
        : `Add ${gaps.length === 1 ? "it" : "them"} in the Profile section.`;
  return `${listingGapsText(gaps)}. ${where}`;
}

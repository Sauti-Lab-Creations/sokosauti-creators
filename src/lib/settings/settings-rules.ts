// The settings page's pure rules: the profile and social form shapes, the
// language chips, the username lock and the password checks. No React, so the
// unit tests read them directly and the page cannot drift from them.

export const NICHES = [
  "Fashion",
  "Beauty",
  "Lifestyle",
  "Tech",
  "Food",
  "Fitness",
  "Travel",
  "Comedy",
  "Music",
  "Education",
  "Business",
  "Gaming",
] as const;

export const LANGUAGE_SUGGESTIONS = [
  "English",
  "Kiswahili",
  "French",
  "Luganda",
  "Kinyarwanda",
  "Amharic",
  "Yoruba",
  "Hausa",
  "Arabic",
  "Portuguese",
] as const;

export const MAX_LANGUAGES = 10;
export const MIN_LANGUAGE_LENGTH = 2;
export const PASSWORD_MIN_LENGTH = 8;

const DAY_MS = 24 * 60 * 60 * 1000;
const HANDLE_COOLDOWN_MS = 30 * DAY_MS;

/** The profile fields this page edits as one form. */
export interface ProfileForm {
  displayName: string;
  handle: string;
  bio: string;
  niche: string;
  region: string;
  city: string;
  languages: string[];
}

/** The social handles and their follower counts, as typed (follower counts are digits only). */
export interface SocialForm {
  instagram: string;
  tiktok: string;
  x: string;
  instagramFollowers: string;
  tiktokFollowers: string;
  xFollowers: string;
}

/** The profile row fields this page reads and writes. */
export interface SettingsProfile {
  display_name?: string | null;
  handle?: string | null;
  bio?: string | null;
  niche?: string | null;
  region?: string | null;
  city?: string | null;
  languages?: string[] | null;
  avatar_url?: string | null;
  cover_url?: string | null;
  instagram_handle?: string | null;
  tiktok_handle?: string | null;
  x_handle?: string | null;
  instagram_followers?: number | null;
  tiktok_followers?: number | null;
  x_followers?: number | null;
  notif_likes?: boolean | null;
  notif_comments?: boolean | null;
  notif_follows?: boolean | null;
  is_brand?: boolean | null;
  handle_updated_at?: string | null;
}

export function profileForm(p: SettingsProfile): ProfileForm {
  return {
    displayName: p.display_name ?? "",
    handle: p.handle ?? "",
    bio: p.bio ?? "",
    niche: p.niche ?? "",
    region: p.region ?? "",
    city: p.city ?? "",
    languages: p.languages ?? [],
  };
}

export function socialForm(p: SettingsProfile): SocialForm {
  return {
    instagram: p.instagram_handle ?? "",
    tiktok: p.tiktok_handle ?? "",
    x: p.x_handle ?? "",
    instagramFollowers: p.instagram_followers?.toString() ?? "",
    tiktokFollowers: p.tiktok_followers?.toString() ?? "",
    xFollowers: p.x_followers?.toString() ?? "",
  };
}

/** The payload the profile save sends: what the creator typed, cleaned the way the listing reads it. */
export function profileSavePayload(f: ProfileForm) {
  return {
    display_name: f.displayName,
    handle: f.handle,
    bio: f.bio,
    niche: f.niche.trim() || null,
    region: f.region.trim() || null,
    city: f.city.trim() || null,
    languages: cleanLanguages(f.languages),
  };
}

/** The payload the social save sends. */
export function socialSavePayload(s: SocialForm) {
  return {
    instagram_handle: s.instagram.trim() || null,
    tiktok_handle: s.tiktok.trim() || null,
    x_handle: s.x.trim() || null,
    instagram_followers: s.instagramFollowers ? Number(s.instagramFollowers) : null,
    tiktok_followers: s.tiktokFollowers ? Number(s.tiktokFollowers) : null,
    x_followers: s.xFollowers ? Number(s.xFollowers) : null,
  };
}

/** Whether two forms hold the same values (both are built with the same key order). */
export function sameForm<T extends object>(a: T, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a niche is one of the preset chips. */
export function isPresetNiche(niche: string): boolean {
  return (NICHES as readonly string[]).includes(niche);
}

/** Adds a language chip: trimmed, at least two letters, no repeat in any case, never past the cap. */
export function addLanguage(list: readonly string[], raw: string): string[] {
  const name = raw.trim();
  if (name.length < MIN_LANGUAGE_LENGTH) return [...list];
  if (list.length >= MAX_LANGUAGES) return [...list];
  if (list.some((l) => l.toLowerCase() === name.toLowerCase())) return [...list];
  return [...list, name];
}

/** The languages as saved: trimmed, short entries dropped, repeats removed, capped. */
export function cleanLanguages(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const name = raw.trim();
    if (name.length < MIN_LANGUAGE_LENGTH) continue;
    if (out.some((l) => l.toLowerCase() === name.toLowerCase())) continue;
    out.push(name);
  }
  return out.slice(0, MAX_LANGUAGES);
}

export interface HandleLockInput {
  isBrand: boolean;
  isPi: boolean;
  handleUpdatedAt: string | null | undefined;
  now: Date;
}

export interface HandleLock {
  locked: boolean;
  hint: string;
}

/** Whether the username can be edited here, and the line that says why not or when it opens. */
export function handleLock({ isBrand, isPi, handleUpdatedAt, now }: HandleLockInput): HandleLock {
  if (isBrand) return { locked: true, hint: "Managed on SokoSauti.com. It can't be changed here." };
  if (isPi)
    return { locked: true, hint: "Linked to your Pi Network username. It can't be changed here." };
  const open = { locked: false, hint: "You can change your username once a month." };
  if (!handleUpdatedAt) return open;
  const sinceChange = now.getTime() - new Date(handleUpdatedAt).getTime();
  if (!Number.isFinite(sinceChange) || sinceChange >= HANDLE_COOLDOWN_MS) return open;
  const days = Math.ceil((HANDLE_COOLDOWN_MS - sinceChange) / DAY_MS);
  return {
    locked: true,
    hint: `Username can be changed once a month. Next change in ${days} day${days === 1 ? "" : "s"}.`,
  };
}

export interface PasswordChecks {
  longEnough: boolean;
  matches: boolean;
  ready: boolean;
}

export function passwordChecks(password: string, confirm: string): PasswordChecks {
  const longEnough = password.length >= PASSWORD_MIN_LENGTH;
  const matches = confirm.length > 0 && password === confirm;
  return { longEnough, matches, ready: longEnough && matches };
}

/**
 * 0 for nothing typed, 1 for too short or weak, 2 for fair, 3 for strong: eight
 * characters or more with at least two kinds of character, and twelve or more
 * with three.
 */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 {
  if (password.length === 0) return 0;
  if (password.length < PASSWORD_MIN_LENGTH) return 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (password.length >= 12 && kinds >= 3) return 3;
  return kinds >= 2 ? 2 : 1;
}

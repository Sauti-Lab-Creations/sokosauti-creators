// What people read for each stored kind (owner, 1 Nov 2026: Reel and Video swapped names).
// Stored values never change: posts.type 'Reel' is a Home video, shown "Video"; posts.type
// 'Video' lives in the Reels tab, shown "Reel". Format keys follow: 'reel' → "Video", 'video' → "Reel".
//
// This is the only place those words live (reels-rename SPEC 1.3): the create, upload and posts copy
// helpers, the delete words, the profile tile, Collabs' deliverable lines and rate card all take
// their kind and place words from here, and tests/vocabulary/* pin the table. Code keeps the stored
// names (`post.type === "Reel"` is a Home video). Pure, so it runs in node and on the server.
//
// The app shows English until the P1.5 translator pass; `sw` holds the drafts for it (Swahili adds
// no plural -s, as SokoSauti's drafts do; the tab keeps its name, Reels).
import { Clapperboard, Image, Play, type LucideIcon } from "lucide-react";

/** posts.type: what the database, the relay and the code store. Never shown. */
export type StoredKind = "Photo" | "Reel" | "Video" | "Write";
/** A booking's format key (rate card `<key>_rate`, `deliverables_breakdown.<key>`, `content_type`). */
export type FormatKey = "photo" | "reel" | "video" | "post";
/** Where a post lives: the Home feed or the Reels tab. */
export type Place = "home" | "reels";
/** A kind's words: "Video", "Videos", "video", "videos". */
export type Words = { label: string; plural: string; noun: string; nouns: string };
/** A stored kind, or "Post" (a carousel, a Write, or a booking's post deliverable). */
export type Kind = StoredKind | "Post";
export type Lang = "en" | "sw";

const POST_EN: Words = { label: "Post", plural: "Posts", noun: "post", nouns: "posts" };
const POST_SW: Words = {
  label: "Chapisho",
  plural: "Machapisho",
  noun: "chapisho",
  nouns: "machapisho",
};

export const KIND_WORDS: { en: Record<Kind, Words>; sw: Record<Kind, Words> } = {
  en: {
    Photo: { label: "Photo", plural: "Photos", noun: "photo", nouns: "photos" },
    // Stored 'Reel': posted to Home, shown as a Video.
    Reel: { label: "Video", plural: "Videos", noun: "video", nouns: "videos" },
    // Stored 'Video': lives in the Reels tab, shown as a Reel.
    Video: { label: "Reel", plural: "Reels", noun: "reel", nouns: "reels" },
    Write: POST_EN,
    Post: POST_EN,
  },
  sw: {
    Photo: { label: "Picha", plural: "Picha", noun: "picha", nouns: "picha" },
    Reel: { label: "Video", plural: "Video", noun: "video", nouns: "video" },
    Video: { label: "Reel", plural: "Reel", noun: "reel", nouns: "reel" },
    Write: POST_SW,
    Post: POST_SW,
  },
};

/** Where each stored kind lives. */
export const PLACE_OF: Record<StoredKind, Place> = {
  Photo: "home",
  Reel: "home",
  Video: "reels",
  Write: "home",
};

/** A place's name: "Home feed", "Reels tab". */
export const PLACE_LABEL: { en: Record<Place, string>; sw: Record<Place, string> } = {
  en: { home: "Home feed", reels: "Reels tab" },
  sw: { home: "Home", reels: "kichupo cha Reels" },
};

/** The stored kind each format key books: the pairing create_booked_post and FITS already use. */
export const FORMAT_KIND: Record<FormatKey, "Photo" | "Reel" | "Video" | "Post"> = {
  photo: "Photo",
  reel: "Reel",
  video: "Video",
  post: "Post",
};

/** Each media kind's icon: a Video (stored Reel) plays on Home, a Reel (stored Video) is a clapperboard. */
export const KIND_ICON: Record<"Photo" | "Reel" | "Video", LucideIcon> = {
  Photo: Image,
  Reel: Play,
  Video: Clapperboard,
};

/** The Reels tab's path (the old `/videos` redirects here). */
export const REELS_PATH = "/reels";

/**
 * The Reels tab's own name (the dock): "Reels" in every language. It is the tab's name, not the
 * plural of a kind: Swahili's plural of a reel is "Reel" (KIND_WORDS.sw), and the tab stays "Reels".
 */
export const REELS_TAB_LABEL: Record<Lang, string> = { en: "Reels", sw: "Reels" };

/**
 * The pre-1 Nov 2026 words of the two video kinds, only for recognising an automatic title stored
 * before the swap ("Reel by Amina" on a Home video). Never shown as a kind's name.
 */
export const LEGACY_LABEL: Record<"Reel" | "Video", string> = { Reel: "Reel", Video: "Video" };

/** The language people read today: English until the P1.5 translator pass. */
const LANG: Lang = "en";

function words(k: Kind | string): Words {
  const table = KIND_WORDS[LANG];
  return (table as Record<string, Words>)[k] ?? table.Photo;
}

/** The Reels tab's name in the language people read (the dock's label). */
export function reelsTabLabel(lang: Lang = LANG): string {
  return REELS_TAB_LABEL[lang];
}

/** A kind's label: "Video" for stored 'Reel', "Reel" for stored 'Video', "Photo", "Post". */
export function kindLabel(k: Kind): string {
  return words(k).label;
}

/** A kind's plural label: "Videos", "Reels", "Photos", "Posts". */
export function kindPlural(k: Kind): string {
  return words(k).plural;
}

/** A kind as a noun inside a sentence: "video", "reel", "photo", or "4 photos" for a carousel. */
export function kindNoun(k: Kind, photos = 1): string {
  if (k === "Photo" && photos > 1) return `${photos} ${KIND_WORDS[LANG].Photo.nouns}`;
  return words(k).noun;
}

/** A kind's plural noun: "videos", "reels", "photos", "posts". */
export function kindNouns(k: Kind): string {
  return words(k).nouns;
}

/** A format key's label: "Video" for 'reel', "Reel" for 'video'. */
export function formatLabel(key: FormatKey): string {
  return kindLabel(FORMAT_KIND[key]);
}

/** A format key's plural label: "Videos" for 'reel', "Reels" for 'video'. */
export function formatPlural(key: FormatKey): string {
  return kindPlural(FORMAT_KIND[key]);
}

/** Where a format's post lives: "Home feed" for photo, reel and post; "Reels tab" for video. */
export function formatPlace(key: FormatKey): string {
  const kind = FORMAT_KIND[key];
  return PLACE_LABEL[LANG][kind === "Post" ? "home" : PLACE_OF[kind]];
}

/** Where a stored kind lives, in words: "Home feed" or "Reels tab". */
export function placeLabel(k: StoredKind): string {
  return PLACE_LABEL[LANG][PLACE_OF[k]];
}

/** A post's kind as people name it: a carousel (2+ photos) or a Write is a "Post". */
export function postKindOf(p: { type: string; slideCount?: number }): Kind {
  if (p.type === "Reel" || p.type === "Video") return p.type;
  if (p.type === "Write" || (p.slideCount ?? 0) > 1) return "Post";
  return "Photo";
}

/** A post's link path: a Reels-tab post opens on /reels, anything else over Home (`?p=`). */
export function postPath(p: { type: string; id: string }): string {
  return `${p.type === "Video" ? REELS_PATH : "/"}?p=${p.id}`;
}

/**
 * A post's title as people read it (SPEC 1.3.1). Stored titles are content and never rewritten,
 * but an automatic title of a video kind made with the old word ("Reel by Amina", "Video on
 * SokoSauti") is exactly "<W> by <name>" or "<W> on SokoSauti": it is shown with today's word.
 * Anything else (a caption line such as "Reel by the lake", a renamed creator) is shown as stored.
 */
export function displayTitle(p: {
  type: string;
  title: string;
  creator?: { display_name?: string | null } | null;
}): string {
  const title = p.title ?? "";
  if (p.type !== "Reel" && p.type !== "Video") return title;
  const now = kindLabel(p.type);
  const name = p.creator?.display_name?.trim();
  for (const w of [LEGACY_LABEL.Reel, LEGACY_LABEL.Video]) {
    if (title === `${w} on SokoSauti`) return `${now} on SokoSauti`;
    if (name && title === `${w} by ${name}`) return `${now} by ${name}`;
  }
  return title;
}

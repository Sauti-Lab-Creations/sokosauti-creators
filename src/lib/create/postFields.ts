// The post's saved fields (spec 4.4 and 4.6): the hidden title, topic and industry, HD, and the
// createPost input built from a draft and its uploaded paths. Every value shown in the composer is
// saved, and nothing is asked that can be worked out.
import { kindLabel, t } from "@/components/create/copy";
import { LOCATION_ENABLED } from "@/components/create/flags";
import type { DeliverableType, Draft, PickedMedia, PostKind } from "@/components/create/types";
import { INDUSTRIES, POST_TOPICS, type PostTopic } from "@/lib/creator-data";
import { containsLink } from "@/lib/moderation";
import { MAX_LOCATION_LENGTH, MAX_TITLE_LENGTH } from "@/lib/posts.shared";

/** localStorage: the last topic picked on this phone. */
export const LAST_TOPIC_KEY = "sokosauti.create.lastTopic";

export type Industry = (typeof INDUSTRIES)[number];

/** The longest title (posts.title, CreateSchema). */
export const TITLE_MAX = MAX_TITLE_LENGTH;

/** The industry a topic files the post under (4.6); Gaming has none. */
export const INDUSTRY_FOR: Record<PostTopic, Industry | null> = {
  Fashion: "Fashion",
  Lifestyle: "Lifestyle",
  Tech: "Tech",
  Beauty: "Beauty & Skincare",
  Travel: "Travel",
  Food: "Food & Drink",
  Music: "Music",
  Art: "Art & Design",
  Comedy: "Comedy",
  Fitness: "Fitness & Sport",
  Education: "Education",
  Business: "Business",
  Gaming: null,
};

/** The topic for a value, matched case-insensitively against POST_TOPICS, or null. */
export function asTopic(value: string | null | undefined): PostTopic | null {
  const v = value?.trim().toLowerCase();
  if (!v) return null;
  return POST_TOPICS.find((topic) => topic.toLowerCase() === v) ?? null;
}

/** The profile's niche as a topic, when it is one (Settings writes `niche`). */
export function nicheToTopic(niche: string | null | undefined): PostTopic | null {
  return asTopic(niche);
}

/** The default topic (4.6): the last one used on this phone, else the niche's, else none. */
export function topicDefault(input: {
  lastUsed: string | null | undefined;
  niche: string | null | undefined;
}): PostTopic | null {
  return asTopic(input.lastUsed) ?? nicheToTopic(input.niche);
}

/** The chip order: the default topic first, then the rest of POST_TOPICS. */
export function topicOrder(first: string | null): PostTopic[] {
  const lead = asTopic(first);
  return lead ? [lead, ...POST_TOPICS.filter((topic) => topic !== lead)] : [...POST_TOPICS];
}

/** The industry for a topic, or null for Gaming and no topic. */
export function industryFor(topic: string | null | undefined): Industry | null {
  const known = asTopic(topic);
  return known ? INDUSTRY_FOR[known] : null;
}

/**
 * `text` cut to at most `max` UTF-16 code units, the way CreateSchema counts, without splitting an
 * emoji's surrogate pair.
 */
function cut(text: string, max = TITLE_MAX): string {
  if (text.length <= max) return text;
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trimEnd();
}

/**
 * The hidden title (4.4): the first non-empty caption line, trimmed and cut to 140 characters;
 * otherwise "{Kind} by Amina Wanjiru" in today's words (src/lib/vocabulary.ts: "Video by Amina
 * Wanjiru" for a Home video). It shows as a heading in PostDetailSheet, so it never says
 * "by you".
 */
export function deriveTitle(caption: string, kind: PostKind, displayName: string | null): string {
  const line = caption
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (line) return cut(line);
  const name = displayName?.trim();
  const type = kindLabel(kind);
  return cut(name ? t("title.auto", { type, name }) : t("title.autoNoName", { type }));
}

/**
 * HD is worked out, never asked (4.4): a video whose short side is at least 1080, or a photo whose
 * original long edge is at least 1440 (the first photo, which is the post's cover).
 */
export function isHd(media: PickedMedia[]): boolean {
  const first = media[0];
  if (!first) return false;
  if (first.type === "video") return Math.min(first.width, first.height) >= 1080;
  return Math.max(first.width, first.height) >= 1440;
}

/**
 * The text a link check objects to, for "Remove “{match}” to post.": the shortest run of up to four
 * words that `containsLink` flags, first in reading order; null when there is no link.
 */
export function linkMatch(text: string): string | null {
  if (!containsLink(text)) return null;
  const words = text.split(/\s+/).filter(Boolean);
  for (let n = 1; n <= 4; n++) {
    for (let i = 0; i + n <= words.length; i++) {
      const run = words.slice(i, i + n).join(" ");
      if (containsLink(run)) return run.replace(/^[("'“‘[]+|[)"'”’\],.!?;:]+$/g, "") || run;
    }
  }
  return cut(text.trim(), 40);
}

/** The last topic picked on this phone, or null (storage may be blocked). */
export function readLastTopic(): string | null {
  try {
    return localStorage.getItem(LAST_TOPIC_KEY);
  } catch {
    return null;
  }
}

/** Remembers the topic of a post that was sent. */
export function saveLastTopic(topic: string | null): void {
  try {
    if (topic) localStorage.setItem(LAST_TOPIC_KEY, topic);
  } catch {
    // Storage blocked: the default falls back to the niche.
  }
}

/** Where a post's files went in `creator-media`. */
export type UploadedPaths = {
  /** The cover JPEG (video), or the first photo. */
  cover: string;
  /** The video file, or null for photos. */
  media: string | null;
  /** Every photo, in order (the first is the cover). */
  slides: string[];
};

/** What `createPost` is sent (src/lib/posts.functions.ts CreateSchema). */
export type NewPostInput = {
  /** The draft's id, so a retried post is the same post (createPost is idempotent on it). */
  id: string;
  type: PostKind;
  title: string;
  caption: string;
  category: string | null;
  industry: string | null;
  is_hd: boolean;
  cover_url: string;
  media_url: string | null;
  trailer_url: string | null;
  slides: string[];
  collab_brand: string | null;
  video_normalized: boolean;
  location?: string;
  /**
   * Brand work: the booking and its format. The server checks the booking with SokoSauti and makes
   * a booked post (the verified label), ignoring collab_brand.
   */
  booking_id?: string;
  content_type?: DeliverableType;
};

/**
 * The createPost input for a draft (4.4): the client id, the derived title, topic and industry,
 * computed HD, the paths by kind, and the paid label. A video is sent as uploaded
 * (`video_normalized: false`); the background normaliser takes it from there. A carousel sends
 * every slide; a single photo sends none. Location is sent only while LOCATION_ENABLED and when the
 * composer set one, cut to the column's limit. Brand work also sends its booking and format.
 */
export function newPostInput(
  draft: Draft,
  paths: UploadedPaths,
  creatorName: string | null,
): NewPostInput {
  const video = draft.kind === "Reel" || draft.kind === "Video";
  const topic = asTopic(draft.topic);
  const brand = draft.collab
    ? draft.collab.brandName
    : draft.paid.on && draft.paid.brand.trim()
      ? draft.paid.brand.trim()
      : null;
  const location = LOCATION_ENABLED ? cut(draft.location?.trim() ?? "", MAX_LOCATION_LENGTH) : "";
  return {
    id: draft.id,
    type: draft.kind,
    title: deriveTitle(draft.caption, draft.kind, creatorName),
    caption: draft.caption,
    category: topic,
    industry: industryFor(topic),
    is_hd: isHd(draft.media),
    cover_url: paths.cover,
    media_url: video ? paths.media : null,
    trailer_url: video ? paths.media : null,
    slides: video || paths.slides.length < 2 ? [] : paths.slides,
    collab_brand: brand,
    video_normalized: !video,
    ...(location ? { location } : {}),
    ...(draft.collab
      ? {
          booking_id: draft.collab.bookingId,
          content_type: draft.contentType ?? draft.collab.contentType,
        }
      : {}),
  };
}

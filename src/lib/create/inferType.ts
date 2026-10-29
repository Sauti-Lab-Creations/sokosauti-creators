// What a pick becomes (spec 4.2) and how a brand booking narrows it (4.3). Pure: the composer, the
// type menu, the flow machine and the upload manager all ask these the same questions.
//
// Reel or Video is decided by duration alone: 90.0 s or less is a Reel, whatever the orientation,
// because + lives on home and home shows Reels but not Videos. An unknown duration is a Video with
// Reel still offered.
import type {
  AllowedType,
  CollabContext,
  DeliverableType,
  PostKind,
} from "@/components/create/types";

/** The longest Reel, in seconds, everywhere. */
export const REEL_MAX_SECONDS = 90;
/** The shortest video we post, in seconds. */
export const MIN_VIDEO_SECONDS = 1;
/** The most photos in one post. */
export const MAX_PHOTOS = 10;

/** A Reel is allowed when the clip is 90.0 s or less, or when its length is unknown. */
export function reelAllowed(duration: number | null): boolean {
  return duration === null || duration <= REEL_MAX_SECONDS;
}

/** The kind of a video by its duration (rule 3): Reel up to 90.0 s, else Video; unknown is Video. */
export function videoKind(duration: number | null): PostKind {
  return duration !== null && duration <= REEL_MAX_SECONDS ? "Reel" : "Video";
}

/**
 * The kind a pick is inferred as (rules 3 to 6): the first video's duration decides Reel or Video,
 * and photos are a Photo (2 or more is a carousel). Record follows the video rule and Take photo
 * the photo rule. A pick with both goes to the mixed dialog first (rule 2) and is asked again once
 * one side is chosen.
 */
export function inferKind(input: {
  videos: number;
  /** The first video's duration in seconds, or null when unknown. */
  duration: number | null;
}): PostKind {
  return input.videos > 0 ? videoKind(input.duration) : "Photo";
}

/** One row of the type menu (S6). */
export type TypeOption = {
  kind: PostKind;
  enabled: boolean;
  /** Why a Reel is greyed out: the clip is over 90 s. */
  disabledReason?: "overReel";
};

function allowedSet(collab: CollabContext | null | undefined): Set<AllowedType> | null {
  const list = collab?.allowedTypes;
  return list && list.length ? new Set(list) : null;
}

/** Whether a booking accepts `kind`, directly or (Photo) through its Post deliverable. */
export function collabAccepts(collab: CollabContext | null | undefined, kind: PostKind): boolean {
  const allowed = allowedSet(collab);
  if (!allowed) return true;
  if (kind === "Photo") return allowed.has("Photo") || allowed.has("Post");
  return allowed.has(kind);
}

/** What the media is, for the menu and its guards. */
export type MediaShape = {
  media: "video" | "photos";
  /** The video's duration, or null (unknown, or photos). */
  duration: number | null;
  collab: CollabContext | null;
};

/**
 * The type menu's kinds for this media (S6): Reel and Video for a video, Photo for photos. Kinds
 * outside a booking's `allowedTypes` are left out (4.3 rule 1).
 */
export function typeOptions(input: MediaShape): TypeOption[] {
  const all: TypeOption[] =
    input.media === "video"
      ? [
          reelAllowed(input.duration)
            ? { kind: "Reel", enabled: true }
            : { kind: "Reel", enabled: false, disabledReason: "overReel" },
          { kind: "Video", enabled: true },
        ]
      : [{ kind: "Photo", enabled: true }];
  return all.filter((o) => collabAccepts(input.collab, o.kind));
}

/**
 * Whether the title opens the type menu. The menu always ends with "Choose different media", so it
 * is offered for a video and for a single photo; a carousel of 2 to 10 photos with no other kind
 * to switch to shows a plain title (S5 item 1).
 */
export function typeMenuOffered(input: MediaShape & { photos: number }): boolean {
  if (input.media === "video") return true;
  return input.photos < 2 || typeOptions(input).length > 1;
}

/** Whether the creator may switch this media to `kind` (the menu's rule, as a guard). */
export function canSwitchTo(kind: PostKind, input: MediaShape): boolean {
  return typeOptions(input).some((o) => o.kind === kind && o.enabled);
}

/**
 * The relay `content_type` for the final kind (4.3 rule 5): Photo is "post" only when the booking
 * takes a Post and not a Photo.
 */
export function contentTypeFor(kind: PostKind, collab: CollabContext | null): DeliverableType {
  if (kind === "Reel") return "reel";
  if (kind === "Video") return "video";
  const allowed = allowedSet(collab);
  return allowed && !allowed.has("Photo") && allowed.has("Post") ? "post" : "photo";
}

/** The outcome of fitting an inferred kind to a booking (4.3). */
export type CollabFit =
  | { ok: true; kind: PostKind; contentType: DeliverableType; switched: boolean }
  | { ok: false; want: "reel" | "video" | "photo" };

/**
 * Fits the inferred kind to a booking's `allowedTypes` (4.3):
 * 1. an allowed kind stays;
 * 2. a sibling is switched to automatically: Reel to Video always, Video to Reel only at 90 s or
 *    less (or unknown); Photo stands for a Post deliverable with `content_type: "post"`;
 * 3. otherwise there is no legal kind, and `want` says what the booking needs (the mismatch card).
 * With no booking, or one without a breakdown, everything is allowed.
 */
export function fitCollab(
  kind: PostKind,
  duration: number | null,
  collab: CollabContext | null,
): CollabFit {
  const fits = (k: PostKind, switched: boolean): CollabFit => ({
    ok: true,
    kind: k,
    contentType: contentTypeFor(k, collab),
    switched,
  });
  if (collabAccepts(collab, kind)) return fits(kind, false);
  if (kind === "Reel" && collabAccepts(collab, "Video")) return fits("Video", true);
  if (kind === "Video" && collabAccepts(collab, "Reel") && reelAllowed(duration)) {
    return fits("Reel", true);
  }
  return { ok: false, want: wantedKind(collab) };
}

/** What a booking asks for, for the mismatch card: a video of any length, else a reel, else photos. */
export function wantedKind(collab: CollabContext | null): "reel" | "video" | "photo" {
  if (collabAccepts(collab, "Video")) return "video";
  if (collabAccepts(collab, "Reel")) return "reel";
  return "photo";
}

/** The kind a booking opens with before anything is picked: its first deliverable type. */
export function collabDefaultKind(collab: CollabContext): PostKind {
  if (collab.contentType === "reel") return "Reel";
  if (collab.contentType === "video") return "Video";
  return "Photo";
}

/** The picker `accept` for a booking (S1 brand work table): video only, photos only, or both. */
export function collabAccept(
  collab: CollabContext | null,
): "video/*" | "image/*" | "image/*,video/*" {
  const videos = collabAccepts(collab, "Reel") || collabAccepts(collab, "Video");
  const photos = collabAccepts(collab, "Photo");
  if (videos && !photos) return "video/*";
  if (photos && !videos) return "image/*";
  return "image/*,video/*";
}

// What a pick becomes (spec 4.2) and how a brand booking narrows it (4.3). Pure: the composer, the
// type menu, the flow machine and the upload manager all ask these the same questions.
//
// Kinds are the stored ones (src/lib/vocabulary.ts has the words): stored Reel is a Video on Home,
// stored Video a Reel in the Reels tab. Owner, 1 Nov 2026: every picked, recorded or dropped video
// opens as a Video (stored Reel) on Home, whatever its length or shape, and the type menu switches
// it to a Reel. There is no length limit for either kind (the 90-second Reel is gone); the 1-second
// minimum and the 500 MB file limit stay.
import type {
  AllowedType,
  CollabContext,
  DeliverableType,
  PostKind,
} from "@/components/create/types";

/** The shortest video we post, in seconds. */
export const MIN_VIDEO_SECONDS = 1;
/** The most photos in one post. */
export const MAX_PHOTOS = 10;

/**
 * The kind a picked video opens as (rule 3, owner 1 Nov 2026): always stored Reel, a Video on Home,
 * whatever its length (unknown included). The type menu switches it to a Reel (stored Video).
 */
export function videoKind(_duration: number | null): PostKind {
  return "Reel";
}

/**
 * The kind a pick is inferred as (rules 3 to 6): a video opens as a Video on Home (stored Reel),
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

/** One row of the type menu (S6). No row is ever disabled for length (the 90 s cap is gone). */
export type TypeOption = {
  kind: PostKind;
  enabled: boolean;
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
 * The type menu's kinds for this media (S6), in drawn order: for a video, "Video · Home feed · any
 * length" (stored Reel) then "Reel · Reels tab · full screen" (stored Video); Photo for photos.
 * Kinds outside a booking's `allowedTypes` are left out (4.3 rule 1).
 */
export function typeOptions(input: MediaShape): TypeOption[] {
  const all: TypeOption[] =
    input.media === "video"
      ? [
          { kind: "Reel", enabled: true },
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
 * 2. a sibling is switched to automatically, both ways at any length (stored Reel ↔ Video: a Home
 *    video and a Reels-tab reel); Photo stands for a Post deliverable with `content_type: "post"`;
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
  if (kind === "Video" && collabAccepts(collab, "Reel")) return fits("Reel", true);
  return { ok: false, want: wantedKind(collab) };
}

/** What a booking asks for, for the mismatch card: a reel (stored Video), else a video, else photos. */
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

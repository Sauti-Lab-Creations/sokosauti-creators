// What happens to a pick once every file is inspected (spec 4.2, 4.3 and 4.5): every file rejected
// is a card, some rejected is a note, photos with a video go to the mixed dialog, then the kind is
// inferred and fitted to the booking. Pure; the copy for cards and notes comes from create/copy.
import { collabMismatchTitle, collabSwitched } from "@/components/create/collabLabels";
import { formatDuration, formatSize, t } from "@/components/create/copy";
import type {
  CollabContext,
  DeliverableType,
  Draft,
  Intent,
  PickNote,
  PickedMedia,
  PickedPhoto,
  PickedVideo,
  PostKind,
  Rejection,
} from "@/components/create/types";
import { FEED_FRAMES, VIDEO_TRIM } from "@/components/create/flags";
import { MAX_RATIO, MIN_RATIO } from "@/lib/media/feedRatio";
import { differs, draftPhotoRatio, homeFrame, photoFit, ratioName } from "@/lib/media/frames";
import { MAX_VIDEO_LABEL } from "@/lib/media/limits";
import {
  MAX_PHOTOS,
  REEL_MAX_SECONDS,
  collabAccepts,
  fitCollab,
  videoKind,
  wantedKind,
} from "./inferType";
import type { Inspected } from "./inspect";
import { postedSeconds } from "./videoEdit";

/** The result of a pick, for the flow machine's INSPECTED event. */
export type PickOutcome =
  /** Nothing usable: the launcher's error card, the collab stage card, or a snackbar. */
  | { status: "rejected"; card: Rejection }
  /** Photos and a video together: the mixed dialog chooses (S4). */
  | { status: "mixed"; photos: PickedPhoto[]; videos: PickedVideo[]; notes: PickNote[] }
  /** Usable media, its kind, and the notes for under the stage. */
  | {
      status: "ok";
      kind: PostKind;
      media: PickedMedia[];
      notes: PickNote[];
      /** The relay content_type when delivering to a booking, else null. */
      contentType: DeliverableType | null;
    };

/** What the pick is for. */
export type PickContext = {
  intent: Intent;
  collab: CollabContext | null;
  /** Photos already in the carousel, for `append` (the total stays at 10 or fewer). */
  existingPhotos?: number;
};

function fitted(
  kind: PostKind,
  duration: number | null,
  media: PickedMedia[],
  notes: PickNote[],
  ctx: PickContext,
): PickOutcome {
  if (!ctx.collab) return { status: "ok", kind, media, notes, contentType: null };
  const fit = fitCollab(kind, duration, ctx.collab);
  if (!fit.ok) {
    // A Reel-only booking and a clip over 90 s: the card keeps the clip for "Trim to 1:30"
    // (create-v3 5.7). The booking checks are unchanged.
    const clip = media[0];
    const keep =
      VIDEO_TRIM &&
      fit.want === "reel" &&
      clip?.type === "video" &&
      clip.duration !== null &&
      clip.duration > REEL_MAX_SECONDS;
    return {
      status: "rejected",
      card: {
        reason: "mismatch",
        collab: ctx.collab,
        want: fit.want,
        ...(keep ? { video: clip } : {}),
      },
    };
  }
  const out: PickNote[] = fit.switched
    ? [...notes, { key: "note.switched", kind: fit.kind, collab: ctx.collab }]
    : notes;
  return { status: "ok", kind: fit.kind, media, notes: out, contentType: fit.contentType };
}

/** Fits a video pick: the first video, its kind by duration, then the booking (4.2 rule 3, 4.3). */
function fromVideos(videos: PickedVideo[], notes: PickNote[], ctx: PickContext): PickOutcome {
  const video = videos[0];
  const out = [...notes];
  if (videos.length > 1) out.push({ key: "note.oneVideo" });
  return fitted(videoKind(video.duration), video.duration, [video], out, ctx);
}

/** Fits a photo pick: up to 10 photos in all (4.2 rule 4). */
function fromPhotos(photos: PickedPhoto[], notes: PickNote[], ctx: PickContext): PickOutcome {
  const room = Math.max(0, MAX_PHOTOS - (ctx.intent === "append" ? (ctx.existingPhotos ?? 0) : 0));
  const out = [...notes];
  if (photos.length > room) out.push({ key: "note.max10" });
  const kept = photos.slice(0, room);
  if (!kept.length) return { status: "rejected", card: { reason: "unknown" } };
  return fitted("Photo", null, kept, out, ctx);
}

/**
 * Turns inspected files into a pick outcome. `append` keeps photos only; a booking keeps only the
 * media it can take before photos and a video are weighed against each other.
 */
export function validatePicked(results: Inspected[], ctx: PickContext): PickOutcome {
  const bad: Rejection[] = [];
  let photos: PickedPhoto[] = [];
  let videos: PickedVideo[] = [];
  for (const r of results) {
    if (!r.ok) bad.push(r.rejection);
    else if (r.media.type === "photo") photos.push(r.media);
    else videos.push(r.media);
  }
  if (!photos.length && !videos.length) {
    return { status: "rejected", card: bad[0] ?? { reason: "unknown" } };
  }
  const notes: PickNote[] = bad.length
    ? [{ key: "note.partial", n: bad.length, first: bad[0] }]
    : [];

  if (ctx.intent === "append") videos = [];
  if (ctx.collab) {
    if (!collabAccepts(ctx.collab, "Photo")) photos = [];
    if (!collabAccepts(ctx.collab, "Reel") && !collabAccepts(ctx.collab, "Video")) videos = [];
    if (!photos.length && !videos.length) {
      const want = wantedKind(ctx.collab);
      return { status: "rejected", card: { reason: "mismatch", collab: ctx.collab, want } };
    }
  }
  if (!photos.length && !videos.length) return { status: "rejected", card: { reason: "unknown" } };
  if (photos.length && videos.length) return { status: "mixed", photos, videos, notes };
  return videos.length ? fromVideos(videos, notes, ctx) : fromPhotos(photos, notes, ctx);
}

/** The mixed dialog's answer (S4): the first video, or the first 10 photos. */
export function chooseMixed(
  mixed: { photos: PickedPhoto[]; videos: PickedVideo[]; notes: PickNote[] },
  choice: "video" | "photos",
  ctx: PickContext,
): PickOutcome {
  return choice === "video"
    ? fromVideos(mixed.videos, mixed.notes, ctx)
    : fromPhotos(mixed.photos, mixed.notes, ctx);
}

/** The object URLs a set of picked media holds (revoked when the flow drops them). */
export function mediaUrls(media: PickedMedia[]): string[] {
  return media.flatMap((m) => (m.type === "video" ? [m.url] : m.previewUrl ? [m.previewUrl] : []));
}

const WANT_KIND: Record<"reel" | "video" | "photo", PostKind> = {
  reel: "Reel",
  video: "Video",
  photo: "Photo",
};

/** A rejection's card copy: title and body (4.3 and 4.5). */
export function rejectionCopy(r: Rejection): { title: string; body: string } {
  switch (r.reason) {
    case "format":
      return { title: t("rej.format.title", { ext: r.ext }), body: t("rej.format.body") };
    case "heic":
      return { title: t("rej.heic.title"), body: t("rej.heic.body") };
    case "bigVideo":
      return {
        title: t("rej.bigVideo.title", { size: formatSize(r.bytes) }),
        body: t("rej.bigVideo.body", { limit: MAX_VIDEO_LABEL }),
      };
    case "bigPhoto":
      return { title: t("rej.bigPhoto.title"), body: t("rej.bigPhoto.body") };
    case "short":
      return { title: t("rej.short.title"), body: t("rej.short.body") };
    case "unreadable":
      return { title: t("rej.unreadable.title"), body: t("rej.unreadable.body") };
    case "gif":
      return { title: t("rej.gif.title"), body: t("rej.gif.body") };
    case "mismatch":
      return {
        title: collabMismatchTitle(r.collab, WANT_KIND[r.want]),
        body:
          r.want === "reel"
            ? t("mismatch.body.reel")
            : r.want === "video"
              ? t("mismatch.body.video")
              : t("mismatch.body.photo"),
      };
    default:
      return { title: t("rej.unknown.title"), body: t("rej.unknown.body") };
  }
}

/** The reason in "{n} files couldn't be used ({reason})": "HEIC", "MKV", or "couldn't open". */
function partialReason(r: Rejection): string {
  if (r.reason === "heic") return t("reason.heic");
  if (r.reason === "format") return r.ext;
  return t("reason.cantOpen");
}

/** A pick note's text. */
export function pickNoteText(n: PickNote): string {
  switch (n.key) {
    case "note.partial": {
      const reason = partialReason(n.first);
      return n.n === 1 ? t("note.partial.one", { reason }) : t("note.partial", { n: n.n, reason });
    }
    case "note.switched":
      return collabSwitched(n.collab, n.kind);
    case "note.max10":
      return t("note.max10");
    case "note.oneVideo":
      return t("note.oneVideo");
  }
}

/** The ratio of a photo's frame in the feed is outside 4:5 to 1.91:1 at "original". */
function outsideFeed(p: PickedPhoto): boolean {
  if (p.gif || !p.width || !p.height) return false;
  const r = p.width / p.height;
  return r < MIN_RATIO || r > MAX_RATIO;
}

/**
 * Every note under the stage, in order (S5 item 4; create-v3 1.4 item 11): the pick's notes, then
 * the ones the draft implies. A video: over 90 s posts as a Video, Home shows a tall Reel's middle
 * at 4:5, a landscape Video fills the Videos screen's width. Photos: the shown photo looks black,
 * a carousel at Original shows photos of another shape whole in photo 1's, a single photo at
 * Original past Home's limits shows whole (owner, 30 Oct 2026: nothing is cut unless the creator
 * crops), a photo the creator's own crop cuts at Original says so, and a GIF posts as it is (whole
 * in a carousel of another shape).
 */
export function stageNotes(draft: Draft, slide = 0): string[] {
  return stageNoteRows(draft, slide).map((n) => n.text);
}

/** A note under the stage; `trimToReel`: it can carry "Trim to 1:30" (create-v3 5.7). */
export type StageNote = { text: string; trimToReel?: boolean };

/**
 * The notes under the stage, as `stageNotes`, with the one that offers "Trim to 1:30" marked: a
 * Video over 90 s (by its trimmed length) while VIDEO_TRIM is on. The composer shows the action
 * only where this phone can trim. A clip trimmed to 90 s or less that posts as a Reel says so.
 */
export function stageNoteRows(draft: Draft, slide = 0): StageNote[] {
  const rows = stageNotesOf(draft, slide);
  return rows.map((text) =>
    text === t("note.overReel") && VIDEO_TRIM ? { text, trimToReel: true } : { text },
  );
}

function stageNotesOf(draft: Draft, slide: number): string[] {
  const out = draft.notes.map(pickNoteText);
  const first = draft.media[0];
  if (first?.type === "video") {
    // A trim decides the length that posts (create-v3 5.7).
    const seconds = postedSeconds(draft);
    if (draft.kind === "Video" && seconds !== null && seconds > REEL_MAX_SECONDS) {
      out.push(t("note.overReel"));
    }
    if (
      VIDEO_TRIM &&
      draft.kind === "Reel" &&
      draft.trim &&
      seconds !== null &&
      first.duration !== null &&
      first.duration > REEL_MAX_SECONDS
    ) {
      out.push(t("note.trimmedReel", { duration: formatDuration(seconds) }));
    }
    if (draft.kind === "Reel" && first.width > 0 && first.height > 0) {
      const tall = first.width / first.height < MIN_RATIO;
      if (FEED_FRAMES ? tall && homeFrame("Reel", first.width, first.height).cropped : tall) {
        out.push(t(FEED_FRAMES ? "note.reelCrop" : "note.reelCrop.legacy"));
      }
    }
    if (FEED_FRAMES && draft.kind === "Video" && first.width > 0 && first.width >= first.height) {
      out.push(t("note.videoLandscape"));
    }
    return out;
  }
  if (!FEED_FRAMES) {
    const shown = draft.media[slide];
    if (shown?.type === "photo") {
      if (draft.aspect === "original" && outsideFeed(shown)) out.push(t("note.photoCrop"));
      if (shown.gif) out.push(t("note.gif"));
    }
    return out;
  }
  const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
  const R = draftPhotoRatio(draft);
  const shown = photos[Math.min(slide, photos.length - 1)];
  if (shown?.black) out.push(t("note.photoBlack"));
  // Shown whole over the soft fill (photoFit): a photo of another shape nobody cropped.
  const whole = (p: PickedPhoto) =>
    !p.gif && photoFit(draft.aspect, p, R, draft.crops[p.key]) === "contain";
  if (photos.length > 1) {
    if (photos.some(whole)) out.push(t("note.carouselShape", { ratio: ratioName(R) }));
  } else if (shown && whole(shown)) {
    out.push(t("note.photoWhole"));
  }
  // The one cut at Original is the creator's own crop (made in Crop after choosing Original, which
  // drops the others): a window smaller than the photo. Say so, and name Reset.
  const crop = shown && !shown.gif ? draft.crops[shown.key] : undefined;
  if (
    shown &&
    crop &&
    draft.aspect === "original" &&
    (crop.w < shown.width || crop.h < shown.height)
  ) {
    out.push(t("note.photoCut"));
  }
  if (shown?.gif) {
    const own = shown.width > 0 && shown.height > 0 ? shown.width / shown.height : R;
    const i = photos.indexOf(shown) + 1;
    out.push(photos.length > 1 && differs(own, R) ? t("note.gifShape", { i }) : t("note.gif"));
  }
  return out;
}

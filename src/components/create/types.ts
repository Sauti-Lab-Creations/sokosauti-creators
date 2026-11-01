// Shared types for the create flow (what happens after the + button): the flow machine, the
// composer and its layers, and the upload manager all build against these. Pure types, no runtime
// code.
//
// The caption contest (P1b) is not built, so there is no "contest" intent or "Contest" kind.
import type { DeliverableRefusal } from "@/lib/collab.server";

/**
 * Why a picker was opened.
 * - upload: the Upload tile (photos or a video), or holding +.
 * - record / photo: the system camera, for a video or a photo.
 * - brand: brand work owed (a launcher card, or Upload on Collabs).
 * - append: more photos for a carousel ("Add photos" in the strip).
 * - replace: different media for the same post ("Choose different media" in the type menu).
 */
export type Intent = "upload" | "record" | "photo" | "brand" | "append" | "replace";

/** What the post is: `posts.type`. A Photo is one photo or a carousel of up to 10. */
export type PostKind = "Reel" | "Video" | "Photo";

/**
 * A layer over the composer. The first five get their own history entry (spec 2.3). "edit" is the
 * Edit layer (create-v3 5.3), or the Adjust layer with EDIT_TOOLS off: one entry, whatever its tab.
 */
export type Layer =
  | "typeMenu"
  | "aspectMenu"
  | "edit"
  | "cover"
  | "preview"
  | "discard"
  | "mixed"
  | "ack"
  /** "Why are some video tools missing?" (create-v3 5.2): a small sheet with no entry of its own. */
  | "toolsInfo";

/** The types a booking accepts (its deliverable breakdown, title case). */
export type AllowedType = "Video" | "Reel" | "Photo" | "Post";

/** The relay's deliverable `content_type` (`publishDeliverable`). */
export type DeliverableType = "video" | "reel" | "photo" | "post";

/**
 * A brand booking the creator is delivering against. The contract is unchanged from the old
 * CreatePostSheet, which re-exports it (src/lib/collab/model.ts imports it from there). Copy about
 * the booking goes through ./collabLabels.ts, so new fields only change that file.
 */
export type CollabContext = {
  bookingId: string;
  campaignCode: string;
  brandName: string;
  /** The brand's SokoSauti username (lower case), shown as "@kilimofresh"; null without one. */
  brandUsername?: string | null;
  /** The brand's SokoSauti user id (bookings.list `brand.user_id`). */
  brandUserId?: string | null;
  brandLogoUrl?: string | null;
  contentType: DeliverableType;
  allowedTypes?: Array<AllowedType>;
};

/**
 * Why a booking can't take a delivery now: checkDeliverable's `reason`, taken from the server's own
 * type (a type-only import, so nothing server-side reaches the bundle).
 */
export type DeliverableBlock = DeliverableRefusal;

/** How photos are framed: every slide uses the same aspect. "original" is the clamped native shape. */
export type Aspect = "4:5" | "1:1" | "original";

/** A crop window in source pixels, after EXIF orientation (and after the photo's own Rotate). */
export type CropRect = { x: number; y: number; w: number; h: number };

/** A quarter-turn rotation from Crop › Rotate (create-v3 5.6), clockwise. */
export type Rotation = 0 | 90 | 180 | 270;

/** A post's look (create-v3 5.4): Original, or one of the eight SokoSauti looks. */
export type LookId =
  | "original"
  | "jua"
  | "pwani"
  | "soko"
  | "machweo"
  | "kahawa"
  | "mvua"
  | "usiku"
  | "kivuli";

/** Light (create-v3 5.5): each tool from −100 to 100 (Warmth, Fade, Vignette from 0); 0 is off. */
export type Light = {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  fade: number;
  vignette: number;
};

export type LightTool = keyof Light;

/** The look and light of the whole post: every photo gets the same, baked into its JPEG. */
export type LookEdit = { look: LookId; strength: number; light: Light };

/** The Edit layer's tabs: Looks, Light and Crop for photos; Trim and Sound for a video (v3b). */
export type EditTab = "looks" | "light" | "crop" | "trim" | "sound";

/**
 * A video's trim (create-v3 5.7), in seconds on the picked file's timeline. `start` is always on a
 * keyframe (a copy-only cut can only start on one).
 */
export type Trim = { start: number; end: number };

/** A picked photo, read and decoded. */
export type PickedPhoto = {
  type: "photo";
  /** Stable id for this item (crop map key, React key). */
  key: string;
  file: File;
  /** The sniffed type of the original. A GIF is uploaded as it is; every other photo as JPEG. */
  mime: string;
  bytes: number;
  /** Size after EXIF orientation. */
  width: number;
  height: number;
  /** Object URL of the decoded stage preview (a JPEG at twice the stage width), or null. */
  previewUrl: string | null;
  /**
   * Crop › Rotate (create-v3 5.6); absent is 0. `width`, `height`, `previewUrl` and the crop are
   * all after it, so the frame rules work unchanged; the bake maps back to the file.
   */
  rotation?: Rotation;
  /** GIFs post unchanged: no crop, no Adjust. */
  gif: boolean;
  /**
   * The preview still looked black after a second try on the main thread (create-v3 2.6): the
   * stage shows it with a note. Absent when it looked fine.
   */
  black?: boolean;
};

/** A picked video, read by a metadata-only <video>. */
export type PickedVideo = {
  type: "video";
  key: string;
  file: File;
  /** The sniffed type: video/mp4, video/quicktime or video/webm. Uploaded with this type. */
  mime: string;
  bytes: number;
  /** 0 when the phone couldn't tell. */
  width: number;
  height: number;
  /** Seconds, or null when unknown (6 s timeout, or the phone can't decode it). */
  duration: number | null;
  /** False when this phone can't show it (S5-i): no stage preview, no cover picker. */
  previewable: boolean;
  /** Object URL for the flow's one shared <video>. */
  url: string;
};

export type PickedMedia = PickedPhoto | PickedVideo;

/** Why a picked file (or a whole pick) can't be used (spec 4.3 and 4.5). */
export type Rejection =
  | { reason: "unknown" | "heic" | "bigPhoto" | "short" | "unreadable" | "gif" }
  | { reason: "format"; ext: "3GP" | "MKV" | "AVI" }
  | { reason: "bigVideo"; bytes: number }
  /** Nothing picked fits the booking; `want` is what it asks for (the mismatch card). */
  | {
      reason: "mismatch";
      collab: CollabContext;
      want: "reel" | "video" | "photo";
      /**
       * A Reel-only booking and a video over 90 s: the clip is kept, so the card can offer "Trim to
       * 1:30" (create-v3 5.7) where this phone can trim.
       */
      video?: PickedVideo;
    };

export type RejectReason = Rejection["reason"];

/** A note under the stage that comes from the pick (the others are worked out from the draft). */
export type PickNote =
  | { key: "note.max10" }
  | { key: "note.oneVideo" }
  /** Some files were left out; `first` gives the reason shown ("HEIC", "MKV", "couldn't open"). */
  | { key: "note.partial"; n: number; first: Rejection }
  /** The kind was switched to fit the booking (S5-f). */
  | { key: "note.switched"; kind: PostKind; collab: CollabContext };

/** The problem a Post tap found, in the order they are checked (S5-d). */
export type Problem =
  | { code: "captionLink"; match: string }
  | { code: "paidBrand" }
  | { code: "fieldLink"; field: "location" | "brand" }
  | { code: "unfunded" }
  /** Media is still being read or its cover made: the tap waits, it is not an error. */
  | { code: "preparing" };

/** Everything the composer edits. Handed to the upload manager on Post. */
export type Draft = {
  /** crypto.randomUUID(): becomes posts.id, so every retry of this post sends the same id. */
  id: string;
  intent: Intent;
  kind: PostKind;
  /** One video, or 1 to 10 photos, in post order. */
  media: PickedMedia[];
  aspect: Aspect;
  /** By PickedPhoto.key. A missing entry means the default centred crop. */
  crops: Record<string, CropRect>;
  /**
   * The look and light for every photo (create-v3 5.9). They live only in the baked files: no
   * database field holds them. Absent is Original with no light.
   */
  edit?: LookEdit;
  /**
   * Trim (create-v3 5.7, VIDEO_TRIM): the part of the video that posts; absent or null is all of
   * it. Like the look, it lives only in the posted file.
   */
  trim?: Trim | null;
  /** Sound off (5.7): the posted file has no audio track. Absent is sound on. */
  mute?: boolean;
  /**
   * The kind was chosen in the type menu or by "Trim to 1:30": it no longer follows the trimmed
   * length (a booking that takes only a Reel or only a Video fixes it too, collabFixesKind).
   */
  kindLocked?: boolean;
  /** The chosen cover time in seconds (video), or null for the default. */
  coverAt: number | null;
  /** The captured cover JPEG (video), or null until it is captured. */
  coverBlob: Blob | null;
  caption: string;
  /** One of POST_TOPICS, or null (topic is optional). */
  topic: string | null;
  /** Only shown and sent while LOCATION_ENABLED; the server drops it otherwise. */
  location: string | null;
  paid: { on: boolean; brand: string };
  waitForWifi: boolean;
  collab: CollabContext | null;
  /** The relay content_type for a collab (follows the final kind, spec 4.3), else null. */
  contentType: DeliverableType | null;
  /** The booking check made when the composer opened: "unknown" until it answers. */
  preflight: "unknown" | "ok" | { blocked: DeliverableBlock };
  /** Notes from the pick (kept the first 10, one video, some rejected, switched for the brief). */
  notes: PickNote[];
  dirty: boolean;
  fromCamera: boolean;
  /** The caption and settings came back from the saved draft (S5-k). */
  restored: boolean;
};

/** The signed-in creator, as the flow needs them (from myProfile). */
export type CreateMe = {
  id: string;
  displayName: string;
  handle: string | null;
  niche: string | null;
  city: string | null;
  isPremium: boolean;
  /** Posts made so far: 0 asks for the first-post acknowledgement and ends on the first-post sheet. */
  postCount: number;
};

/** Where the composer was opened from: the launcher, or straight from Collabs. */
export type ComposerFrom = "launcher" | "collab";

/** The launcher sheet (S1). */
export type LauncherFlow = {
  s: "launcher";
  /** The error card: every picked file was rejected (S1-d), or nothing fit the booking. */
  card: Rejection | null;
  /** The recovery banner after Android closed the app mid-pick (S1-e). */
  banner: "camera" | "picker" | null;
  /** "Camera didn't open?" after two quick camera cancels in a row (S1-f). */
  deniedHint: "record" | "photo" | null;
  /** The last quick camera cancel, to count two in a row. */
  quickCancel: { intent: "record" | "photo"; n: number } | null;
};

/** The system picker or camera is open over the flow (S2). */
export type PickingFlow = {
  s: "picking";
  intent: Intent;
  from: "launcher" | "composer" | "collab";
  /** The booking this pick is for (brand work), else null. */
  collab: CollabContext | null;
  /** Where a cancel returns: the launcher as it was, or the composer as it was. */
  launcher: LauncherFlow | null;
  composer: ComposingFlow | null;
};

/** The composer is reading the picked files (S3). */
export type ReadingFlow = {
  s: "reading";
  intent: Intent;
  from: "launcher" | "composer" | "collab";
  files: File[];
  collab: CollabContext | null;
  /** The composer the pick was made from (append, replace, an empty collab stage), else null. */
  composer: ComposingFlow | null;
};

/** The composer is open (S5). */
export type ComposingFlow = {
  s: "composing";
  from: ComposerFrom;
  draft: Draft;
  layer: Layer | null;
  /** The Edit layer's open tab; switching tabs adds no history entry (R8). */
  editTab?: EditTab;
  problem: Problem | null;
  /** No usable media: an empty collab stage, or a pick waiting on the mixed dialog. */
  empty: boolean;
  /** A rejection shown in the empty stage (S5-h). */
  card: Rejection | null;
  /** The photos and video waiting on the mixed dialog (S4). */
  mixed: { photos: PickedPhoto[]; videos: PickedVideo[]; notes: PickNote[] } | null;
};

/** Post was accepted: the thumbnail flies to the posting row or pill, then the flow closes (S12). */
export type HandoffFlow = { s: "handoff"; draft: Draft; from: ComposerFrom };

/** The whole flow (spec 2.2). */
export type Flow =
  | { s: "closed" }
  | LauncherFlow
  | PickingFlow
  | ReadingFlow
  | ComposingFlow
  | HandoffFlow;

/** Props of the lazy composer chunk (src/components/create/Composer.tsx). */
export type ComposerProps = {
  /** The reading or composing state to render; events go to createStore's `dispatchCreate`. */
  flow: ReadingFlow | ComposingFlow;
  /** The signed-in creator: defaults, the automatic title, the first-post check. */
  me: CreateMe;
  /** Low device tier: 120 ms fades instead of motion, no pulse, no shake. */
  lowTier: boolean;
};

// The create flow as a pure state machine (spec 2.2): the launcher, the system picker, reading the
// pick, the composer and its layers, and the handoff to the upload manager. `step` returns the next
// state and the side effects to run, so every transition and guard is tested in node
// (tests/create/createMachine.test.ts). The store (createStore.ts) runs the effects it owns
// (track, the pending flag, the saved draft, enqueue, revoking URLs) and hands the rest to the UI:
// the picker click, haptics, the snackbar, the guard entry and the handoff flight. The back stack
// and status bar follow the state through `backLayers`, `backOverlay` and `themeFor`.
import type { TrackEvent, TrackEvents } from "@/lib/analytics/track";
import { COMPOSER_LAYERS, type EntryLayer, type SyncOptions } from "@/lib/android/backStack";
import type { Haptic } from "@/lib/android/haptics";
import { THEME_COLORS } from "@/lib/android/themeColor";
import {
  canSwitchTo,
  collabAccept,
  collabDefaultKind,
  contentTypeFor,
} from "@/lib/create/inferType";
import {
  clampTrim,
  coverInRange,
  draftVideo,
  kindFixed,
  kindForLength,
  normalizeTrim,
  postedSeconds,
  tenth,
  trimCap,
} from "@/lib/create/videoEdit";
import type { DraftSeed } from "@/lib/create/persist";
import { DEFAULT_EDIT, NO_LIGHT, editOf, lightChanged, lightRange } from "@/lib/create/looks";
import { linkMatch } from "@/lib/create/postFields";
import { chooseMixed, mediaUrls, type PickOutcome } from "@/lib/create/validatePicked";
import { differs, draftPhotoRatio, refitCrop } from "@/lib/media/frames";
import { containsLink } from "@/lib/moderation";
import { EDIT_TOOLS, FEED_FRAMES, PHOTO_LOOKS, PHOTO_ROTATE, VIDEO_TRIM } from "./flags";
import type {
  CollabContext,
  ComposerFrom,
  ComposingFlow,
  CreateMe,
  Draft,
  EditTab,
  Flow,
  Intent,
  LauncherFlow,
  Layer,
  LightTool,
  LookId,
  PickNote,
  PickedMedia,
  PickedPhoto,
  PickingFlow,
  Problem,
  ReadingFlow,
  Rejection,
  Rotation,
  Trim,
} from "./types";

/** The hidden inputs AppShell mounts (S2), one per accept and capture combination. */
export type PickerInput = "upload" | "record" | "photo" | "images" | "videos";

/** Which input to click, and how it is set up. */
export type PickerSpec = {
  input: PickerInput;
  accept: string;
  multiple: boolean;
  capture?: "environment";
};

/** Changes the composer makes to the draft. */
export type DraftPatch = Partial<
  Omit<Draft, "id" | "intent" | "collab" | "dirty" | "fromCamera" | "restored">
>;

/** The intents the launcher's tiles and cards start a pick with. */
export type LauncherIntent = "upload" | "record" | "photo" | "brand";

export type CreateEvent =
  /** The + button. */
  | { type: "OPEN"; source: "fab" }
  /** Holding + (PLUS_HOLD_TO_UPLOAD): the launcher, and the photo picker over it in one gesture. */
  | { type: "OPEN"; source: "hold" }
  /** From Collabs: an empty composer for the booking, and its filtered picker in the same tap. */
  | { type: "OPEN"; source: "collab"; collab: CollabContext; seed: DraftSeed }
  /** On AppShell mount after Android closed the app mid-pick (S1-e). */
  | { type: "OPEN"; source: "recovery"; banner: "camera" | "picker" }
  /** "Choose {video} again" or "Choose another file" after a failed post: that picker again. */
  | { type: "OPEN"; source: "again"; intent: "upload" | "record" | "photo" }
  /** "Edit post" on a failed post: the composer with its draft. */
  | { type: "OPEN"; source: "edit"; draft: Draft }
  | { type: "CLOSE" }
  /** A launcher tile or brand card, or a pick from the composer (append, replace, empty stage). */
  | { type: "PICK"; intent: Intent; collab?: CollabContext }
  /** The picker or camera closed with nothing. `quick`: within 700 ms of the tap. */
  | { type: "PICKER_CANCEL"; quick?: boolean }
  | { type: "FILES"; files: File[] }
  /** The files were read (inspect + validatePicked); `seed` starts the draft for a new composer. */
  | { type: "INSPECTED"; outcome: PickOutcome; seed: DraftSeed }
  /** The mixed dialog: keep the video, the photos, or (null) cancel. */
  | { type: "CHOOSE_MIXED"; choice: "video" | "photos" | null }
  /** `view`: not the creator's own change (a default cover, the booking check), so no dirtying. */
  | { type: "EDIT"; patch: DraftPatch; view?: boolean }
  | { type: "OPEN_LAYER"; layer: Layer }
  | { type: "CLOSE_LAYER" }
  /** The tools row (create-v3 5.2): the Edit layer, on a tab. One history entry for the layer. */
  | { type: "EDIT_OPEN"; tab: EditTab }
  /** Another tab inside the Edit layer: no history entry (R8). */
  | { type: "EDIT_TAB"; tab: EditTab }
  /** A look for every photo; a new look starts at full strength. */
  | { type: "SET_LOOK"; look: LookId }
  /** The look's strength, 0 to 100, committed when the slider is let go. */
  | { type: "SET_STRENGTH"; n: number }
  | { type: "SET_LIGHT"; tool: LightTool; value: number }
  | { type: "RESET_LIGHT" }
  /**
   * Crop › Rotate (5.6): the photo turned a quarter clockwise, with its new preview made by the
   * composer. Its crop starts again centred; when it is photo 1 at Original the others are refit.
   */
  | {
      type: "ROTATE";
      key: string;
      rotation: Rotation;
      width: number;
      height: number;
      previewUrl: string | null;
      black?: boolean;
    }
  /**
   * Trim (create-v3 5.7): the range that posts, its start already on a keyframe. Kept inside the
   * clip, at least 1 s and, as a Reel the creator chose, at most 90 s; the kind follows the length
   * unless it is fixed; a cover now outside the range is chosen again.
   */
  | { type: "SET_TRIM"; start: number; end: number }
  /** Sound (5.7): off posts the video with no audio track. */
  | { type: "SET_MUTE"; on: boolean }
  /**
   * "Trim to 1:30" (5.7): a Reel of the first 90 s, kind fixed, and Edit › Trim open. From a note,
   * the type menu, or a Reel-only booking's card (which keeps the clip for it).
   */
  | { type: "TRIM_TO_REEL"; from: "note" | "typeMenu" | "card"; end?: number }
  /** Android back, from the back stack (never straight from popstate), or the app bar's arrow. */
  | { type: "BACK" }
  | { type: "DISCARD" }
  | { type: "KEEP_EDITING" }
  /** Post. `needsAck`: first post ever and not yet acknowledged. `preparing`: media not ready. */
  | { type: "SUBMIT"; needsAck: boolean; preparing?: boolean }
  | { type: "ACK_OK" }
  | { type: "HANDOFF_DONE" }
  /** The launcher's recovery banner X, its error card, or the camera hint going away. */
  | { type: "DISMISS"; what: "banner" | "card" | "hint" };

/** What the machine needs to know about the world. */
export type MachineEnv = {
  /** The signed-in creator, or null (the launcher then shows its sign-in card). */
  me: CreateMe | null;
  /** PLUS_HOLD_TO_UPLOAD: holding + opens the picker straight away. */
  holdToUpload: boolean;
};

type TrackEffect = {
  [E in TrackEvent]: { type: "track"; event: E; props?: TrackEvents[E] };
}[TrackEvent];

export type CreateEffect =
  /** Click the hidden input now, inside the tap (never deferred). */
  | { type: "openPicker"; intent: Intent; picker: PickerSpec }
  | { type: "haptic"; name: Exclude<Haptic, "success"> }
  | TrackEffect
  /** A snackbar: a rejected append or replace pick, or a kind switched for the brief (S5-f). */
  | { type: "snack"; note: Rejection | PickNote }
  /** "Every photo now uses photo 1's shape.": a carousel's R moved by more than 1 %. */
  | { type: "shapeSnack" }
  | { type: "revoke"; urls: string[] }
  /** sessionStorage `sokosauti.create.pending`: set before a picker opens, cleared after. */
  | { type: "pending"; value: { intent: Intent; bookingId?: string } | null }
  | { type: "clearSavedDraft" }
  /** Hand the draft to the upload manager, as the signed-in creator's (`ownerId`). */
  | { type: "enqueue"; draft: Draft; firstPost: boolean; creatorName: string; ownerId: string }
  /** Run the thumbnail flight, then send HANDOFF_DONE. */
  | { type: "handoff"; draft: Draft; from: ComposerFrom }
  /** The draft just became dirty: the back stack arms its guard entry. */
  | { type: "armGuard" };

export type Step = { flow: Flow; effects: CreateEffect[] };

export const CLOSED: Flow = { s: "closed" };

export const LAUNCHER: LauncherFlow = {
  s: "launcher",
  card: null,
  banner: null,
  deniedHint: null,
  quickCancel: null,
};

const ALL = "image/*,video/*";

/** The picker for an intent (S2, and S1's brand work table). */
export function pickerFor(
  intent: Intent,
  ctx: { collab?: CollabContext | null; media?: "video" | "photos" | null } = {},
): PickerSpec {
  switch (intent) {
    case "record":
      return { input: "record", accept: "video/*", multiple: false, capture: "environment" };
    case "photo":
      return { input: "photo", accept: "image/*", multiple: false, capture: "environment" };
    case "append":
      return { input: "images", accept: "image/*", multiple: true };
    case "replace":
      return ctx.media === "video"
        ? { input: "videos", accept: "video/*", multiple: false }
        : { input: "images", accept: "image/*", multiple: true };
    case "brand": {
      const accept = collabAccept(ctx.collab ?? null);
      if (accept === "video/*") return { input: "videos", accept, multiple: false };
      if (accept === "image/*") return { input: "images", accept, multiple: true };
      return { input: "upload", accept: ALL, multiple: true };
    }
    case "upload":
      return { input: "upload", accept: ALL, multiple: true };
  }
}

/** A new, empty draft for a pick or a booking. */
export function newDraft(seed: DraftSeed, intent: Intent, collab: CollabContext | null): Draft {
  const kind = collab ? collabDefaultKind(collab) : "Photo";
  const fromCamera = intent === "record" || intent === "photo";
  const caption = seed.caption ?? "";
  return {
    id: seed.id,
    intent,
    kind,
    media: [],
    // Nothing is cut unless the creator chooses to (owner, 30 Oct 2026): every photo starts whole.
    aspect: "original",
    crops: {},
    edit: DEFAULT_EDIT,
    coverAt: null,
    coverBlob: null,
    caption,
    topic: seed.topic,
    location: seed.location ?? null,
    paid: collab ? { on: true, brand: collab.brandName } : (seed.paid ?? { on: false, brand: "" }),
    waitForWifi: seed.waitForWifi,
    collab,
    contentType: collab ? contentTypeFor(kind, collab) : null,
    preflight: "unknown",
    notes: [],
    dirty: fromCamera || caption.trim() !== "",
    fromCamera,
    restored: !!seed.restored,
  };
}

/**
 * The draft with the picked media: its kind, notes and content_type; crops, the look and the cover
 * start over.
 */
function withMedia(draft: Draft, outcome: Extract<PickOutcome, { status: "ok" }>): Draft {
  return {
    ...draft,
    kind: outcome.kind,
    media: outcome.media,
    notes: outcome.notes,
    contentType: draft.collab
      ? (outcome.contentType ?? contentTypeFor(outcome.kind, draft.collab))
      : null,
    crops: {},
    edit: DEFAULT_EDIT,
    trim: null,
    mute: false,
    kindLocked: false,
    coverAt: null,
    coverBlob: null,
  };
}

function composing(from: ComposerFrom, draft: Draft): ComposingFlow {
  return {
    s: "composing",
    from,
    draft,
    layer: null,
    problem: null,
    empty: draft.media.length === 0,
    card: null,
    mixed: null,
  };
}

/** Every object URL the state holds (revoked when the flow drops them). */
function heldUrls(flow: Flow): string[] {
  if (flow.s === "composing") {
    const mixed = flow.mixed ? mediaUrls([...flow.mixed.photos, ...flow.mixed.videos]) : [];
    return [...mediaUrls(flow.draft.media), ...mixed, ...cardUrls(flow.card)];
  }
  if (flow.s === "picking" || flow.s === "reading") {
    return flow.composer ? heldUrls(flow.composer) : [];
  }
  return [];
}

/** A rejection without the clip a Reel-only booking's card keeps (anywhere but that card). */
function withoutClip(card: Rejection): Rejection {
  if (card.reason !== "mismatch" || !card.video) return card;
  const { video: _video, ...rest } = card;
  return rest;
}

/** The clip a Reel-only booking's card keeps for "Trim to 1:30". */
function cardUrls(card: Rejection | null): string[] {
  return card?.reason === "mismatch" && card.video ? [card.video.url] : [];
}

function revoke(urls: string[]): CreateEffect[] {
  return urls.length ? [{ type: "revoke", urls }] : [];
}

/** The first problem a Post tap finds, in the order S5-d lists them, or null. */
export function findProblem(draft: Draft, preparing = false): Problem | null {
  const match = linkMatch(draft.caption);
  if (match) return { code: "captionLink", match };
  const paidOn = !draft.collab && draft.paid.on;
  if (paidOn && !draft.paid.brand.trim()) return { code: "paidBrand" };
  if (containsLink(draft.location)) return { code: "fieldLink", field: "location" };
  if (paidOn && containsLink(draft.paid.brand)) return { code: "fieldLink", field: "brand" };
  if (draft.collab && typeof draft.preflight === "object") return { code: "unfunded" };
  if (preparing) return { code: "preparing" };
  return null;
}

/** The layers that hold a history entry, bottom to top (spec 2.3): the back stack's own. */
export type BackLayer = EntryLayer;

const ENTRY_LAYERS: readonly Layer[] = COMPOSER_LAYERS;

/**
 * The history entries the flow should hold for this state. The back stack reconciles history with
 * this list: a spare entry left by a cancelled picker is popped at the next back, a missing one is
 * pushed at the next gesture. The discard sheet, mixed dialog and acknowledgement have no entry of
 * their own, and the guard is gone while the discard sheet is up (back consumed it).
 */
export function backLayers(flow: Flow): BackLayer[] {
  switch (flow.s) {
    case "closed":
    case "handoff":
      return [];
    case "launcher":
      return ["launcher"];
    case "picking":
    case "reading":
      if (flow.composer) return backLayers(flow.composer);
      return flow.from === "launcher" ? ["launcher", "composer"] : ["composer"];
    case "composing": {
      const out: BackLayer[] = flow.from === "launcher" ? ["launcher", "composer"] : ["composer"];
      if (flow.draft.dirty && flow.layer !== "discard") out.push("guard");
      if (flow.layer && ENTRY_LAYERS.includes(flow.layer)) out.push(flow.layer as BackLayer);
      return out;
    }
  }
}

/**
 * The overlays without an entry that back closes first (useBackStack's `discard` and `dialog`):
 * the discard sheet, and the mixed or first-post dialog. Pass with `backLayers(flow)`.
 */
export function backOverlay(flow: Flow): SyncOptions {
  const composer =
    flow.s === "composing"
      ? flow
      : flow.s === "picking" || flow.s === "reading"
        ? flow.composer
        : null;
  const layer = composer?.layer ?? null;
  return {
    discard: layer === "discard",
    dialog: layer === "mixed" || layer === "ack" || layer === "toolsInfo",
  };
}

/**
 * The status bar colour for this state (spec 2.5). `appBar`: the composer is scrolled past its
 * stage, so its app bar shows the #14110E surface.
 */
export function themeFor(flow: Flow, opts: { appBar?: boolean } = {}): string {
  if (flow.s === "launcher") return THEME_COLORS.launcher;
  if (flow.s === "picking" && !flow.composer && flow.from === "launcher") {
    return THEME_COLORS.launcher;
  }
  if (flow.s === "composing") {
    if (flow.layer === "edit" || flow.layer === "cover" || flow.layer === "preview") {
      return THEME_COLORS.media;
    }
    if (
      flow.layer === "discard" ||
      flow.layer === "mixed" ||
      flow.layer === "ack" ||
      flow.layer === "toolsInfo"
    ) {
      return THEME_COLORS.scrim;
    }
    // The menus leave the app bar on screen.
    if (opts.appBar) return THEME_COLORS.appBar;
  }
  return THEME_COLORS.app;
}

/** Which surfaces are on screen: the launcher (also dimmed under a picker), the composer. */
export function surfaces(flow: Flow): { launcher: boolean; composer: boolean } {
  switch (flow.s) {
    case "launcher":
      return { launcher: true, composer: false };
    case "picking":
      return { launcher: flow.from === "launcher" && !flow.composer, composer: !!flow.composer };
    case "reading":
      return { launcher: flow.from === "launcher", composer: true };
    case "composing":
    case "handoff":
      return { launcher: flow.from === "launcher", composer: true };
    default:
      return { launcher: false, composer: false };
  }
}

/** Whether the flow is on screen (feed autoplay and the normaliser pause while it is). */
export function isOpen(flow: Flow): boolean {
  return flow.s !== "closed";
}

/** The draft being edited or handed off, if any. */
export function currentDraft(flow: Flow): Draft | null {
  if (flow.s === "composing" || flow.s === "handoff") return flow.draft;
  if (flow.s === "picking" || flow.s === "reading") return flow.composer?.draft ?? null;
  return null;
}

/** The media items of a flow's draft (for the stage, the strip and the flight). */
export function draftMedia(flow: Flow): PickedMedia[] {
  return currentDraft(flow)?.media ?? [];
}

function pick(
  intent: Intent,
  from: PickingFlow["from"],
  collab: CollabContext | null,
  launcher: LauncherFlow | null,
  composerState: ComposingFlow | null,
): Step {
  const first = composerState?.draft.media[0];
  const picker = pickerFor(intent, {
    collab,
    media: first ? (first.type === "video" ? "video" : "photos") : null,
  });
  return {
    flow: { s: "picking", intent, from, collab, launcher, composer: composerState },
    effects: [
      { type: "pending", value: collab ? { intent, bookingId: collab.bookingId } : { intent } },
      { type: "openPicker", intent, picker },
    ],
  };
}

/**
 * One shape per carousel (create-v3 1.4 item 3): when R changes (the aspect, photo 1 at Original
 * after a reorder or a removal) every saved crop is refit around its centre at the same zoom, unless
 * the edit set the crops itself. A carousel at Original whose R moved by more than 1 % says so.
 */
function refitCrops(
  before: Draft,
  after: Draft,
  setCrops: boolean,
): { draft: Draft; snack: boolean } {
  if (!FEED_FRAMES || setCrops) return { draft: after, snack: false };
  const from = draftPhotoRatio(before);
  const to = draftPhotoRatio(after);
  if (from === to) return { draft: after, snack: false };
  // A removed photo's crop is kept as it was. When Undo puts it back, R is the one it was framed
  // at again: a crop already at the new R (and not at the old) keeps the creator's framing.
  const crops: Draft["crops"] = { ...after.crops };
  for (const m of after.media) {
    const crop = after.crops[m.key];
    if (m.type !== "photo" || m.gif || !crop) continue;
    const shape = crop.h > 0 ? crop.w / crop.h : 0;
    if (!differs(shape, to) && differs(shape, from)) continue;
    crops[m.key] = refitCrop(crop, m.width, m.height, from, to);
  }
  const photos = after.media.filter((m) => m.type === "photo").length;
  return {
    draft: { ...after, crops },
    snack: photos > 1 && after.aspect === "original" && differs(to, from),
  };
}

/**
 * The Edit layer's tabs for a draft (create-v3 5.3): Looks and Light while PHOTO_LOOKS is on and
 * the post has a photo that isn't a GIF, Crop for any photo; Trim and Sound for a video this phone
 * can show while VIDEO_TRIM is on (the tools row offers them only where it can trim, 5.7).
 */
export function editTabs(draft: Pick<Draft, "media">): EditTab[] {
  const clip = draftVideo(draft);
  if (clip) return VIDEO_TRIM && EDIT_TOOLS && clip.previewable ? ["trim", "sound"] : [];
  const photos = draft.media.filter((m): m is PickedPhoto => m.type === "photo");
  if (!photos.length) return [];
  const looks = PHOTO_LOOKS && EDIT_TOOLS && photos.some((p) => !p.gif);
  return looks ? ["looks", "light", "crop"] : ["crop"];
}

/** A change the Edit layer made: the new draft, dirty, with its guard and analytics. */
function edited(flow: ComposingFlow, next: Draft, extra: CreateEffect[] = []): Step {
  const draft: Draft = { ...next, dirty: true };
  return {
    flow: { ...flow, draft, problem: null },
    effects: [...extra, ...dirtied(flow.draft, draft)],
  };
}

/** Crop › Rotate: the turned photo in, its old preview out, its crop centred again. */
function rotated(flow: ComposingFlow, e: Extract<CreateEvent, { type: "ROTATE" }>): Step {
  const before = flow.draft;
  const i = before.media.findIndex((m) => m.key === e.key);
  const old = before.media[i];
  // The photo went (removed while its preview was made): its new preview goes too.
  if (!PHOTO_ROTATE || !old || old.type !== "photo" || old.gif) {
    return { flow, effects: e.previewUrl ? revoke([e.previewUrl]) : [] };
  }
  const photo: PickedPhoto = {
    ...old,
    rotation: e.rotation,
    width: e.width,
    height: e.height,
    previewUrl: e.previewUrl,
  };
  if (e.black) photo.black = true;
  else delete photo.black;
  const media = before.media.map((m, k) => (k === i ? photo : m));
  const crops = { ...before.crops };
  delete crops[e.key];
  const refit = refitCrops(before, { ...before, media, crops }, false);
  const urls = old.previewUrl && old.previewUrl !== e.previewUrl ? [old.previewUrl] : [];
  return edited(flow, refit.draft, [
    ...revoke(urls),
    ...(refit.snack ? [{ type: "shapeSnack" } as const] : []),
    { type: "track", event: "rotate", props: {} },
  ]);
}

/** The Edit layer's events (create-v3 5.3 to 5.6), or null when the event is another kind. */
function editStep(flow: ComposingFlow, event: CreateEvent): Step | null {
  const same: Step = { flow, effects: [] };
  const draft = flow.draft;
  const look = editOf(draft.edit);
  switch (event.type) {
    case "EDIT_OPEN": {
      if (flow.empty || flow.layer) return same;
      const tabs = editTabs(draft);
      if (!tabs.length) return same;
      const tab = tabs.includes(event.tab) ? event.tab : tabs[tabs.length - 1];
      return {
        flow: { ...flow, layer: "edit", editTab: tab },
        effects: [{ type: "track", event: "edit_open", props: { tab, kind: draft.kind } }],
      };
    }
    case "EDIT_TAB":
      if (flow.layer !== "edit" || !editTabs(draft).includes(event.tab)) return same;
      return { flow: { ...flow, editTab: event.tab }, effects: [] };
    case "SET_LOOK": {
      if (!PHOTO_LOOKS || event.look === look.look) return same;
      const next = { ...look, look: event.look, strength: 100 };
      return edited(flow, { ...draft, edit: next }, [
        { type: "track", event: "look_set", props: { look: event.look, strength: 100 } },
      ]);
    }
    case "SET_STRENGTH": {
      const n = Math.round(Math.min(100, Math.max(0, event.n)));
      if (!PHOTO_LOOKS || n === look.strength) return same;
      return edited(flow, { ...draft, edit: { ...look, strength: n } }, [
        { type: "track", event: "look_set", props: { look: look.look, strength: n } },
      ]);
    }
    case "SET_LIGHT": {
      const { min, max } = lightRange(event.tool);
      const value = Math.round(Math.min(max, Math.max(min, event.value)));
      if (!PHOTO_LOOKS || value === look.light[event.tool]) return same;
      const light = { ...look.light, [event.tool]: value };
      return edited(flow, { ...draft, edit: { ...look, light } }, [
        { type: "track", event: "light_set", props: { tool: event.tool } },
      ]);
    }
    case "RESET_LIGHT":
      if (!PHOTO_LOOKS || !lightChanged(look.light)) return same;
      return edited(flow, { ...draft, edit: { ...look, light: NO_LIGHT } });
    case "ROTATE":
      return rotated(flow, event);
    case "SET_TRIM":
      return trimmed(flow, { start: event.start, end: event.end });
    case "SET_MUTE": {
      const clip = draftVideo(draft);
      if (!VIDEO_TRIM || !clip || !!draft.mute === event.on) return same;
      return edited(
        flow,
        { ...draft, mute: event.on },
        event.on ? [{ type: "track", event: "mute_on", props: {} }] : [],
      );
    }
    case "TRIM_TO_REEL":
      return trimToReel(flow, event);
    default:
      return null;
  }
}

/**
 * A new trim (5.7): kept inside the clip and its cap; the whole clip is no trim. The kind follows
 * the length unless it is fixed (Reel up to 90.0 s, else Video, with the booking's content type),
 * and a cover now outside the range is cleared so the composer picks one inside it.
 */
function trimmed(flow: ComposingFlow, want: Trim): Step {
  const draft = flow.draft;
  const clip = draftVideo(draft);
  if (!VIDEO_TRIM || !clip || clip.duration === null || clip.duration <= 0) {
    return { flow, effects: [] };
  }
  const duration = clip.duration;
  const range = clampTrim(want, duration, trimCap(draft, duration));
  const trim = normalizeTrim({ start: tenth3(range.start), end: tenth3(range.end) }, duration);
  const same = (a: Trim | null | undefined, b: Trim | null) =>
    (!a && !b) || (!!a && !!b && a.start === b.start && a.end === b.end);
  if (same(draft.trim, trim)) return { flow, effects: [] };
  const before = postedSeconds(draft) ?? duration;
  const next: Draft = { ...draft, trim };
  const after = postedSeconds(next) ?? duration;
  if (!kindFixed(draft)) {
    const kind = kindForLength(after);
    if (kind !== draft.kind) {
      next.kind = kind;
      if (draft.collab) next.contentType = contentTypeFor(kind, draft.collab);
    }
  }
  const range2 = trim ?? { start: 0, end: duration };
  if (!coverInRange(draft.coverAt, range2)) {
    next.coverAt = null;
    next.coverBlob = null;
  }
  return edited(flow, next, [
    {
      type: "track",
      event: "trim_set",
      props: {
        before_s: tenth(before),
        after_s: tenth(after),
        kind_change: next.kind !== draft.kind,
      },
    },
  ]);
}

/** Thousandths: what the trim keeps (keyframes sit between tenths). */
function tenth3(t: number): number {
  return Math.round(t * 1000) / 1000;
}

/**
 * "Trim to 1:30" (5.7): a Reel of the clip's first 90 s, its kind fixed, opened on Edit › Trim.
 * On a Reel-only booking's card the kept clip becomes the draft's media first.
 */
function trimToReel(flow: ComposingFlow, e: Extract<CreateEvent, { type: "TRIM_TO_REEL" }>): Step {
  if (!VIDEO_TRIM || !EDIT_TOOLS) return { flow, effects: [] };
  const card = flow.card;
  let base = flow;
  if (flow.empty && card?.reason === "mismatch" && card.video) {
    const video = card.video;
    base = {
      ...flow,
      empty: false,
      card: null,
      draft: {
        ...flow.draft,
        media: [video],
        notes: [],
        crops: {},
        edit: DEFAULT_EDIT,
        coverAt: null,
        coverBlob: null,
        dirty: true,
      },
    };
  }
  const draft = base.draft;
  const clip = draftVideo(draft);
  if (base.empty || !clip || !clip.previewable || clip.duration === null) {
    return { flow, effects: [] };
  }
  const end = Math.min(clip.duration, Math.max(1, e.end ?? 90), 90);
  const trim = normalizeTrim({ start: 0, end: tenth3(end) }, clip.duration);
  const next: Draft = {
    ...draft,
    kind: "Reel",
    kindLocked: true,
    trim,
    contentType: draft.collab ? contentTypeFor("Reel", draft.collab) : draft.contentType,
  };
  if (!coverInRange(next.coverAt, trim ?? { start: 0, end: clip.duration })) {
    next.coverAt = null;
    next.coverBlob = null;
  }
  const step = edited({ ...base, layer: "edit", editTab: "trim" }, next, [
    { type: "track", event: "trim_to_reel", props: { from: e.from } },
    { type: "track", event: "edit_open", props: { tab: "trim", kind: "Reel" } },
  ]);
  // The first edit of a fresh draft from the card arms the guard like any other.
  return base !== flow && !flow.draft.dirty
    ? {
        ...step,
        effects: [...step.effects.filter((x) => x.type !== "armGuard"), { type: "armGuard" }],
      }
    : step;
}

function dirtied(before: Draft, after: Draft): CreateEffect[] {
  return !before.dirty && after.dirty ? [{ type: "armGuard" }] : [];
}

/** Notes the creator should also hear about at once: a kind switched for the brief (S5-f). */
function snacksFor(notes: PickNote[]): CreateEffect[] {
  return notes.filter((n) => n.key === "note.switched").map((note) => ({ type: "snack", note }));
}

/** Leaves the composer: back to the launcher, or closed when it was opened from Collabs. */
function leaveComposer(flow: ComposingFlow): Flow {
  return flow.from === "launcher" ? LAUNCHER : CLOSED;
}

/** Post: the draft goes to the upload manager as the signed-in creator's. */
function handoff(flow: ComposingFlow, me: CreateMe): Step {
  const draft = flow.draft;
  return {
    flow: { s: "handoff", draft, from: flow.from },
    effects: [
      { type: "haptic", name: "confirm" },
      { type: "track", event: "post_tapped", props: { kind: draft.kind, collab: !!draft.collab } },
      {
        type: "enqueue",
        draft,
        firstPost: me.postCount === 0,
        creatorName: me.displayName,
        ownerId: me.id,
      },
      { type: "handoff", draft, from: flow.from },
    ],
  };
}

/** Applies a usable pick to the composer it was made from (append, replace, or an empty stage). */
function intoComposer(
  composer: ComposingFlow,
  intent: Intent,
  outcome: Extract<PickOutcome, { status: "ok" }>,
): Step {
  const before = composer.draft;
  if (intent === "append") {
    const draft: Draft = {
      ...before,
      media: [...before.media, ...outcome.media],
      notes: [...before.notes, ...outcome.notes],
      dirty: true,
    };
    return {
      flow: { ...composer, draft, layer: null, problem: null, empty: false, card: null },
      effects: dirtied(before, draft),
    };
  }
  const replaced = before.media.length > 0;
  const draft: Draft = { ...withMedia(before, outcome), dirty: before.dirty || replaced };
  return {
    flow: {
      ...composer,
      draft,
      layer: null,
      problem: null,
      empty: false,
      card: null,
      mixed: null,
    },
    effects: [
      ...revoke(mediaUrls(before.media)),
      ...dirtied(before, draft),
      ...snacksFor(outcome.notes),
    ],
  };
}

/** One transition: the next state and its side effects. Events that don't apply change nothing. */
export function step(flow: Flow, event: CreateEvent, env: MachineEnv): Step {
  const same: Step = { flow, effects: [] };

  if (event.type === "CLOSE") {
    if (flow.s === "closed") return same;
    return {
      flow: CLOSED,
      effects: [
        // After the handoff the upload job owns the media and its URLs.
        ...(flow.s === "handoff" ? [] : revoke(heldUrls(flow))),
        ...(flow.s === "picking" ? [{ type: "pending", value: null } as const] : []),
      ],
    };
  }

  switch (flow.s) {
    case "closed":
      return closedStep(event, env);
    case "launcher":
      return launcherStep(flow, event, env);
    case "picking":
      return pickingStep(flow, event, env);
    case "reading":
      return readingStep(flow, event, env);
    case "composing":
      return composingStep(flow, event, env);
    case "handoff":
      return event.type === "HANDOFF_DONE" ? { flow: CLOSED, effects: [] } : same;
  }
}

function closedStep(event: CreateEvent, env: MachineEnv): Step {
  if (event.type !== "OPEN") return { flow: CLOSED, effects: [] };
  const opened = (source: TrackEvents["launcher_opened"]["source"]): CreateEffect => ({
    type: "track",
    event: "launcher_opened",
    props: { source },
  });
  // Signed out, every way in shows the launcher: its sign-in card explains.
  const plain = event.source === "fab" || (event.source === "hold" && !env.holdToUpload);
  if (plain || (!env.me && event.source !== "recovery")) {
    return {
      flow: LAUNCHER,
      effects: [{ type: "haptic", name: "tick" }, opened(event.source === "hold" ? "hold" : "fab")],
    };
  }
  switch (event.source) {
    case "hold": {
      const s = pick("upload", "launcher", null, LAUNCHER, null);
      return {
        flow: s.flow,
        effects: [
          opened("hold"),
          { type: "track", event: "intent_chosen", props: { intent: "upload" } },
          ...s.effects,
        ],
      };
    }
    case "recovery":
      return { flow: { ...LAUNCHER, banner: event.banner }, effects: [opened("recovery")] };
    case "collab": {
      const empty = composing("collab", newDraft(event.seed, "brand", event.collab));
      const s = pick("brand", "collab", event.collab, null, empty);
      return { flow: s.flow, effects: [opened("collab"), ...s.effects] };
    }
    case "again": {
      const s = pick(event.intent, "launcher", null, LAUNCHER, null);
      return {
        flow: s.flow,
        effects: [
          { type: "track", event: "intent_chosen", props: { intent: event.intent } },
          ...s.effects,
        ],
      };
    }
    case "edit": {
      const from: ComposerFrom = event.draft.collab ? "collab" : "launcher";
      const draft = event.draft;
      return {
        flow: composing(from, draft),
        effects: draft.dirty ? [{ type: "armGuard" }] : [],
      };
    }
  }
}

function launcherStep(flow: LauncherFlow, event: CreateEvent, env: MachineEnv): Step {
  const same: Step = { flow, effects: [] };
  if (event.type === "BACK") return { flow: CLOSED, effects: [] };
  if (event.type === "DISMISS") {
    if (event.what === "banner") return { flow: { ...flow, banner: null }, effects: [] };
    if (event.what === "card") return { flow: { ...flow, card: null }, effects: [] };
    return { flow: { ...flow, deniedHint: null, quickCancel: null }, effects: [] };
  }
  if (event.type !== "PICK" || !env.me) return same;
  if (event.intent === "append" || event.intent === "replace") return same;
  const collab = event.intent === "brand" ? (event.collab ?? null) : null;
  if (event.intent === "brand" && !collab) return same;
  // A tile tap dismisses the error card (S1-d).
  const s = pick(event.intent, "launcher", collab, { ...flow, card: null }, null);
  return {
    flow: s.flow,
    effects: [
      { type: "haptic", name: "tick" },
      { type: "track", event: "intent_chosen", props: { intent: event.intent } },
      ...s.effects,
    ],
  };
}

function pickingStep(flow: PickingFlow, event: CreateEvent, env: MachineEnv): Step {
  if (event.type === "PICKER_CANCEL" || event.type === "BACK") {
    const effects: CreateEffect[] = [
      { type: "pending", value: null },
      { type: "track", event: "picker_cancelled", props: { intent: flow.intent } },
    ];
    if (flow.composer) return { flow: flow.composer, effects };
    const before = flow.launcher ?? LAUNCHER;
    const quick = event.type === "PICKER_CANCEL" && event.quick;
    if (quick && (flow.intent === "record" || flow.intent === "photo")) {
      const n = before.quickCancel?.intent === flow.intent ? before.quickCancel.n + 1 : 1;
      return {
        flow: {
          ...before,
          quickCancel: { intent: flow.intent, n },
          deniedHint: n >= 2 ? flow.intent : before.deniedHint,
        },
        effects,
      };
    }
    return { flow: { ...before, quickCancel: null }, effects };
  }
  if (event.type !== "FILES") return { flow, effects: [] };
  if (!event.files.length) return pickingStep(flow, { type: "PICKER_CANCEL" }, env);
  const reading: ReadingFlow = {
    s: "reading",
    intent: flow.intent,
    from: flow.from,
    files: event.files,
    collab: flow.collab ?? flow.composer?.draft.collab ?? null,
    composer: flow.composer,
  };
  return { flow: reading, effects: [{ type: "pending", value: null }] };
}

function readingStep(flow: ReadingFlow, event: CreateEvent, env: MachineEnv): Step {
  if (event.type === "BACK") return { flow: flow.composer ?? LAUNCHER, effects: [] };
  // Adding or replacing media: what is typed while the pick is read goes into the composer at
  // once, so Back (or a rejected pick) keeps it and nothing is applied twice.
  if (event.type === "EDIT" && flow.composer) {
    const s = composingStep(flow.composer, event, env);
    return s.flow.s === "composing"
      ? { flow: { ...flow, composer: s.flow }, effects: s.effects }
      : { flow, effects: [] };
  }
  if (event.type !== "INSPECTED") return { flow, effects: [] };
  const { outcome } = event;
  if (outcome.status === "rejected") {
    const effects: CreateEffect[] = [
      { type: "haptic", name: "error" },
      { type: "track", event: "rejected", props: { reason: outcome.card.reason } },
    ];
    // From the launcher: back to it with the error card; the spare entry stays. Only a booking's
    // own stage keeps a clip for "Trim to 1:30" (the composer revoked it here).
    if (!flow.composer) return { flow: { ...LAUNCHER, card: withoutClip(outcome.card) }, effects };
    // An empty stage (Collabs) shows the card in the stage.
    if (flow.composer.empty) {
      return { flow: { ...flow.composer, layer: null, card: outcome.card }, effects };
    }
    // Append or replace: the composer stays as it was, the snackbar says why.
    return {
      flow: flow.composer,
      effects: [...effects, { type: "snack", note: withoutClip(outcome.card) }],
    };
  }
  const base =
    flow.composer ?? composing("launcher", newDraft(event.seed, flow.intent, flow.collab));
  if (outcome.status === "mixed") {
    return {
      flow: {
        ...base,
        layer: "mixed",
        card: null,
        mixed: { photos: outcome.photos, videos: outcome.videos, notes: outcome.notes },
      },
      effects: [],
    };
  }
  const picked: CreateEffect = {
    type: "track",
    event: "media_picked",
    props: {
      kind: outcome.kind,
      count: outcome.media.length,
      bytes: outcome.media.reduce((n, m) => n + m.bytes, 0),
    },
  };
  if (flow.composer) {
    const s = intoComposer(flow.composer, flow.intent, outcome);
    return { flow: s.flow, effects: [picked, ...s.effects] };
  }
  const draft = withMedia(base.draft, outcome);
  return {
    flow: { ...base, draft, empty: false },
    effects: [
      picked,
      ...(draft.dirty ? [{ type: "armGuard" } as const] : []),
      ...snacksFor(outcome.notes),
    ],
  };
}

function composingStep(flow: ComposingFlow, event: CreateEvent, env: MachineEnv): Step {
  const same: Step = { flow, effects: [] };
  const draft = flow.draft;

  // The mixed dialog is modal: only its answer, or back, gets through.
  if (flow.layer === "mixed") {
    if (event.type !== "CHOOSE_MIXED" && event.type !== "BACK") return same;
    const mixed = flow.mixed;
    const urls = mixed ? mediaUrls([...mixed.photos, ...mixed.videos]) : [];
    const choice = event.type === "CHOOSE_MIXED" ? event.choice : null;
    if (!choice || !mixed) {
      // Cancelling the dialog cancels the pick: back to the launcher, or the empty stage.
      if (flow.empty && flow.from === "launcher") return { flow: LAUNCHER, effects: revoke(urls) };
      return { flow: { ...flow, layer: null, mixed: null }, effects: revoke(urls) };
    }
    const outcome = chooseMixed(mixed, choice, { intent: "upload", collab: draft.collab });
    if (outcome.status !== "ok") {
      // The kept side doesn't fit the booking: its card shows in the stage.
      const card = outcome.status === "rejected" ? outcome.card : null;
      return {
        flow: { ...flow, layer: null, mixed: null, card },
        effects: [{ type: "haptic", name: "error" }, ...revoke(urls)],
      };
    }
    const kept = mediaUrls(outcome.media);
    const dropped = revoke(urls.filter((u) => !kept.includes(u)));
    const s = intoComposer({ ...flow, layer: null, mixed: null }, "replace", outcome);
    return { flow: s.flow, effects: [...dropped, ...s.effects] };
  }

  const editing = editStep(flow, event);
  if (editing) return editing;

  switch (event.type) {
    case "PICK": {
      // From the composer: more photos, different media, or media for an empty stage.
      if (!env.me) return same;
      const photos = draft.media.filter((m) => m.type === "photo").length;
      const allowed =
        event.intent === "append"
          ? photos > 0 && photos < 10
          : event.intent === "replace"
            ? !flow.empty
            : event.intent === "brand"
              ? !!draft.collab && flow.empty
              : event.intent === "upload" && !draft.collab && flow.empty;
      if (!allowed) return same;
      const s = pick(event.intent, "composer", draft.collab, null, {
        ...flow,
        layer: null,
        card: null,
      });
      return {
        flow: s.flow,
        effects: [
          { type: "haptic", name: "tick" },
          { type: "track", event: "intent_chosen", props: { intent: event.intent } },
          // A card's kept clip goes with the card.
          ...revoke(cardUrls(flow.card)),
          ...s.effects,
        ],
      };
    }

    case "EDIT": {
      const patch = { ...event.patch };
      if (patch.kind && patch.kind !== draft.kind) {
        const first = draft.media[0];
        const ok = canSwitchTo(patch.kind, {
          media: first?.type === "video" ? "video" : "photos",
          // A trim decides: a 2-minute clip trimmed to 80 s may be a Reel (create-v3 5.7).
          duration: first?.type === "video" ? postedSeconds(draft) : null,
          collab: draft.collab,
        });
        if (!ok) delete patch.kind;
        // Chosen in the type menu: the kind no longer follows the trimmed length.
        else if (first?.type === "video") patch.kindLocked = true;
      }
      // Original means the whole photo (owner, 30 Oct 2026): choosing it drops every crop, so a
      // crop made at 4:5 or 1:1 never comes back refit to cut a photo under a line that says
      // nothing is cut. A crop made in Crop at Original afterwards is the creator's own and stays.
      if (
        FEED_FRAMES &&
        patch.aspect === "original" &&
        draft.aspect !== "original" &&
        !("crops" in patch)
      ) {
        patch.crops = {};
      }
      const refit = refitCrops(draft, { ...draft, ...patch }, "crops" in patch);
      const next: Draft = refit.draft;
      if (patch.kind && draft.collab) next.contentType = contentTypeFor(patch.kind, draft.collab);
      if (!event.view) next.dirty = true;
      const effects: CreateEffect[] = refit.snack ? [{ type: "shapeSnack" }] : [];
      if (patch.kind && patch.kind !== draft.kind) {
        effects.push({
          type: "track",
          event: "type_overridden",
          props: { from: draft.kind, to: patch.kind },
        });
      }
      return {
        flow: { ...flow, draft: next, problem: event.view ? flow.problem : null },
        effects: [...effects, ...dirtied(draft, next)],
      };
    }

    case "OPEN_LAYER": {
      const { layer } = event;
      // The discard sheet opens through BACK; the mixed dialog and acknowledgement open themselves.
      if (layer === "mixed" || layer === "ack" || layer === "discard" || flow.empty) return same;
      const first = draft.media[0];
      if ((layer === "edit" || layer === "aspectMenu") && first?.type !== "photo") return same;
      // "Why are some video tools missing?" (5.2): a video's, with VIDEO_TRIM.
      if (layer === "toolsInfo") {
        return VIDEO_TRIM && first?.type === "video"
          ? { flow: { ...flow, layer }, effects: [] }
          : same;
      }
      // Straight to the layer (EDIT_TOOLS off: today's Adjust) opens on Crop.
      if (layer === "edit") return { flow: { ...flow, layer, editTab: "crop" }, effects: [] };
      const video = first?.type === "video" ? first : null;
      if ((layer === "cover" || layer === "preview") && video && !video.previewable) return same;
      if (layer === "cover" && !video) return same;
      return { flow: { ...flow, layer }, effects: [] };
    }

    case "CLOSE_LAYER":
    case "KEEP_EDITING":
      if (!flow.layer) return same;
      return { flow: { ...flow, layer: null }, effects: [] };

    case "BACK": {
      // A layer closes first (Edit and Cover keep their changes; on the discard sheet back means
      // Keep editing; on the acknowledgement it cancels the post and stays).
      if (flow.layer) return { flow: { ...flow, layer: null }, effects: [] };
      if (draft.dirty) return { flow: { ...flow, layer: "discard" }, effects: [] };
      return { flow: leaveComposer(flow), effects: revoke(heldUrls(flow)) };
    }

    case "DISCARD":
      return {
        flow: leaveComposer(flow),
        effects: [
          ...revoke(heldUrls(flow)),
          { type: "clearSavedDraft" },
          { type: "track", event: "discarded" },
        ],
      };

    case "SUBMIT": {
      // Signed out, nothing can be posted (the composer closes).
      if (flow.empty || flow.layer || !env.me) return same;
      const problem = findProblem(draft, event.preparing);
      if (problem) {
        // Waiting for media is not an error: the button shimmers and the tap waits.
        const effects: CreateEffect[] =
          problem.code === "preparing" ? [] : [{ type: "haptic", name: "error" }];
        return { flow: { ...flow, layer: null, problem }, effects };
      }
      if (event.needsAck) return { flow: { ...flow, layer: "ack", problem: null }, effects: [] };
      return handoff({ ...flow, layer: null, problem: null }, env.me);
    }

    case "ACK_OK":
      if (flow.layer !== "ack" || !env.me) return same;
      return handoff({ ...flow, layer: null, problem: null }, env.me);

    default:
      return same;
  }
}

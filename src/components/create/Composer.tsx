import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, Globe2, Info, Lock, Scissors } from "lucide-react";
import { typeMenuOffered } from "@/lib/create/inferType";
import { decodePreview } from "@/lib/create/compressImage";
import { browserInspectEnv, inspectFiles } from "@/lib/create/inspect";
import { cssFilter, opsFor, vignetteBackground } from "@/lib/create/looks";
import {
  draftSeed,
  needsFirstPostAck,
  saveDraftFields,
  saveFirstPostAck,
  saveWifiOnly,
  type DraftSeed,
} from "@/lib/create/persist";
import { linkMatch } from "@/lib/create/postFields";
import { draftPhotoRatio, postRatio, ratioName } from "@/lib/media/frames";
import {
  mediaUrls,
  pickNoteText,
  rejectionCopy,
  stageNoteRows,
  validatePicked,
  type PickOutcome,
} from "@/lib/create/validatePicked";
import { editedBytes, videoEdited } from "@/lib/create/videoEdit";
import { containsLink } from "@/lib/moderation";
import { flyToUploadTarget } from "@/lib/upload/flight";
import { showDataLine } from "@/lib/upload/netPolicy";
import { cn } from "@/lib/utils";
import { EYEBROW, FOCUS } from "@/components/collab/ui";
import { ActionBar } from "./ActionBar";
import { AdjustLayer, AspectMenu } from "./AdjustLayer";
import { CaptionField } from "./CaptionField";
import { brandOf, collabBrief, collabUnfunded } from "./collabLabels";
import {
  CAPTION_TOP_PX,
  PROBLEM_TOP_PX,
  draftNoun,
  editsFor,
  handoffTarget,
  insertAtCaret,
  moveItem,
  photoCount,
  postLabel,
  problemView,
  readingEdits,
  readingPostLabel,
  readingTitle,
  slideFit,
  titleA11y,
  titleText,
  type TypedWhileReading,
} from "./composerLogic";
import {
  EASE_ACCEL,
  EASE_DECEL,
  LOW_TIER_MS,
  STATE_LAYER,
  asideWhen,
  shake,
  useAfter,
  useFlowVideo,
  useLatest,
  useSettled,
} from "./composerHooks";
import { formatSize, t } from "./copy";
import { CoverPicker } from "./CoverPicker";
import { newDraft, type DraftPatch } from "./createMachine";
import {
  dispatchCreate,
  getCreateFlow,
  onCreateEffect,
  setComposerAppBar,
  useCreate,
} from "./createStore";
import { DiscardSheet } from "./DiscardSheet";
import { EDIT_TOOLS, FEED_FRAMES, VIDEO_TRIM } from "./flags";
import { FirstPostAck } from "./FirstPostAck";
import { FullPreview } from "./FullPreview";
import { GuidelinesLink } from "./GuidelinesLink";
import { MediaStage, type StageLayer } from "./MediaStage";
import { PostSettings } from "./PostSettings";
import { leaveCreateThen } from "./shellUi";
import { SlideStrip } from "./SlideStrip";
import { Snackbar, type Snack } from "./Snackbar";
import { ToolsInfoSheet } from "./ToolsInfoSheet";
import { ToolsRow } from "./ToolsRow";
import { TypeMenu, type MenuAnchor } from "./TypeMenu";
import { useComposerPage, usePreflight, useVideoCover } from "./useComposerWork";
import { useVideoTools } from "./useVideoTools";
import type {
  ComposerFrom,
  ComposerProps,
  ComposingFlow,
  Draft,
  PickedPhoto,
  Problem,
  Rotation,
} from "./types";

/** The Edit layer (create-v3 5.3): its own chunk, fetched once the composer has photos. */
const loadEditLayer = () => import("./EditLayer");
const EditLayer = lazy(loadEditLayer);

function revokeAll(urls: string[]) {
  for (const u of urls) {
    try {
      URL.revokeObjectURL(u);
    } catch {
      // Already revoked.
    }
  }
}

/**
 * The object URLs an outcome keeps (the rest of what inspect made is dropped). A Reel-only
 * booking's own stage keeps a refused clip over 90 s for "Trim to 1:30" (create-v3 5.7).
 */
function keptUrls(outcome: PickOutcome, cardKeepsClip = false): string[] {
  if (outcome.status === "ok") return mediaUrls(outcome.media);
  if (outcome.status === "mixed") return mediaUrls([...outcome.photos, ...outcome.videos]);
  const card = outcome.card;
  if (cardKeepsClip && card.reason === "mismatch" && card.video) return [card.video.url];
  return [];
}

/** Photos are decoded for the stage at twice its width (S3). */
function previewWidth(): number {
  const w = typeof window === "undefined" ? 390 : Math.min(window.innerWidth, 480);
  return Math.round(Math.max(1, w - 32) * 2);
}

function anchorOf(el: HTMLElement | null): MenuAnchor | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom, width: r.width };
}

/** Scrolls `el` to `top` px below the top of the screen. */
function scrollToTop(
  container: HTMLElement | null,
  el: Element | null,
  top: number,
  lowTier: boolean,
) {
  if (!container || !el) return;
  const delta = el.getBoundingClientRect().top - top;
  if (Math.abs(delta) < 2) return;
  container.scrollBy({ top: delta, behavior: lowTier ? "auto" : "smooth" });
}

/**
 * The element the handoff flies: the first slide (or the cover) over the stage, made for one frame
 * so the flight can copy it.
 */
function flightSource(stage: HTMLElement | null, draft: Draft) {
  if (!stage || typeof document === "undefined") return null;
  const r = stage.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const first = draft.media[0];
  let url: string | null = null;
  let own = false;
  if (first?.type === "photo") url = first.previewUrl;
  else if (draft.coverBlob) {
    url = URL.createObjectURL(draft.coverBlob);
    own = true;
  }
  // The post's look flies with it, its vignette too (the bake makes the file after the handoff).
  const { ops, vignette } =
    first?.type === "photo" && !first.gif ? opsFor(draft.edit) : { ops: [], vignette: 0 };
  const shade = vignetteBackground(vignette);
  const el = document.createElement(url && !shade ? "img" : "div");
  // A photo 1 that posts whole (past Home's limits at Original) flies whole, as the stage shows it.
  const whole =
    first?.type === "photo" && slideFit(draft, first, draftPhotoRatio(draft)) === "contain";
  const fit = whole ? "contain" : "cover";
  if (url && !shade) (el as HTMLImageElement).src = url;
  else if (url) {
    // A vignette is a layer over the picture, as on the stage: the picture and the shade fly as one.
    const img = document.createElement("img");
    img.src = url;
    Object.assign(img.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
    img.style.objectFit = fit;
    if (ops.length) img.style.filter = cssFilter(ops);
    const over = document.createElement("div");
    Object.assign(over.style, { position: "absolute", inset: "0", background: shade });
    el.append(img, over);
  }
  if (ops.length && !shade) el.style.filter = cssFilter(ops);
  Object.assign(el.style, {
    position: "fixed",
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    overflow: "hidden",
    borderRadius: "24px",
    background: "#14110E",
    pointerEvents: "none",
  });
  if (!shade) el.style.objectFit = fit;
  document.body.appendChild(el);
  return {
    el,
    release() {
      if (own && url) URL.revokeObjectURL(url);
    },
  };
}

/**
 * The full-screen composer (spec S3 to S12): reading the pick, then editing one post on a stage
 * that is the feed render, with the caption, the few saved settings and one Post button. It runs
 * the reading work (inspect, validate, then INSPECTED), the booking check, the default cover and
 * the cover capture, keeps the caption in sessionStorage, keeps the action bar above the keyboard,
 * and on Post flies the first slide to the posting row or pill before HANDOFF_DONE. Events go to
 * the flow machine through createStore; the back stack and status bar follow the machine in
 * CreateFlow.
 */
export default function Composer({ flow, me, lowTier }: ComposerProps) {
  const navigate = useNavigate();
  const reading = flow.s === "reading" ? flow : null;
  const composer: ComposingFlow | null = flow.s === "composing" ? flow : flow.composer;
  const composing = flow.s === "composing";
  // The store's own state: the composer may still show while a picker is open over it, and the
  // machine takes edits only once the store is composing again.
  const live = useCreate().s === "composing" && composing;
  const layer = composing ? flow.layer : null;
  const problem: Problem | null = composing ? flow.problem : null;

  // The first pick's seed (no composer yet): its id, defaults and any restored caption.
  const seedRef = useRef<{ files: File[]; seed: DraftSeed } | null>(null);
  if (reading && !reading.composer && seedRef.current?.files !== reading.files) {
    seedRef.current = { files: reading.files, seed: draftSeed({ me, collab: reading.collab }) };
  }
  // Caption and settings stay editable while a fresh pick is read; the edits wait here, for that
  // pick only. With a composer (adding or replacing media) they go to it at once (EDIT).
  const [typed, setTyped] = useState<TypedWhileReading>({ files: null, patch: {} });
  const buffer: DraftPatch = editsFor(typed, reading && !reading.composer ? reading.files : null);
  const seedDraft =
    reading && !reading.composer && seedRef.current
      ? newDraft(seedRef.current.seed, reading.intent, reading.collab)
      : null;
  const base = composer?.draft ?? seedDraft;
  const draft: Draft | null = base ? (reading ? { ...base, ...buffer } : base) : null;

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleBtnRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const briefRef = useRef<HTMLDivElement>(null);
  const captionWrapRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLTextAreaElement | null>(null);
  const helperRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLInputElement | null>(null);
  const locationRef = useRef<HTMLInputElement | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const exitAnim = useRef<Animation | null>(null);

  const [slide, setSlide] = useState(0);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  // The Edit layer stays mounted after it first opens, so it can animate out.
  const [editMounted, setEditMounted] = useState(false);
  const editOpen = composing && flow.layer === "edit";
  useEffect(() => {
    if (editOpen) setEditMounted(true);
  }, [editOpen]);
  // The photo whose turned preview is being made (Crop › Rotate).
  const [rotating, setRotating] = useState<string | null>(null);
  const [stageHidden, setStageHidden] = useState(false);
  // The status bar follows the app bar's scrolled surface (CreateFlow's themeFor).
  useEffect(() => {
    setComposerAppBar(stageHidden);
    return () => setComposerAppBar(false);
  }, [stageHidden]);
  const [captionFocused, setCaptionFocused] = useState(false);
  const [alertText, setAlertText] = useState("");
  const [statusText, setStatusText] = useState("");
  const [feedback, setFeedback] = useState<{ seq: number; problem: Problem } | null>(null);
  const [snack, setSnack] = useState<Snack | null>(null);
  const [clearedRestore, setClearedRestore] = useState<string | null>(null);
  const snackSeq = useRef(0);
  const removed = useRef(new Map<number, { photo: PickedPhoto; index: number }>());
  const filmstrips = useRef(new Map<string, string[]>());

  const media = draft?.media ?? [];
  const first = media[0];
  const clip = first?.type === "video" ? first : null;
  // A Reel-only booking's card that kept a clip over 90 s, for "Trim to 1:30" (create-v3 5.7).
  const cardClip = composer?.card?.reason === "mismatch" ? (composer.card.video ?? null) : null;
  // Whether this phone can trim the video (Trim and Sound, or why not), asked in idle time.
  const videoTools = useVideoTools(clip ?? cardClip);
  const photos = media.filter((m): m is PickedPhoto => m.type === "photo");
  const video = useFlowVideo(clip?.previewable ? clip.url : null);
  const meRef = useLatest(me);
  const draftRef = useLatest(draft);
  const lowTierRef = useLatest(lowTier);

  // ---- reading the pick (S3): inspect, validate, then INSPECTED ----
  const readingRef = useLatest(reading);
  const bufferRef = useLatest(buffer);
  const readingFiles = reading?.files ?? null;
  useEffect(() => {
    const r = readingRef.current;
    if (!readingFiles || !r) return;
    let cancelled = false;
    (async () => {
      const results = await inspectFiles(readingFiles, browserInspectEnv(), previewWidth());
      const outcome = validatePicked(results, {
        intent: r.intent,
        collab: r.collab,
        existingPhotos: r.composer ? photoCount(r.composer.draft) : 0,
      });
      const made = results.flatMap((x) => (x.ok ? mediaUrls([x.media]) : []));
      const cur = getCreateFlow();
      if (cancelled || cur.s !== "reading" || cur.files !== readingFiles) {
        revokeAll(made);
        return;
      }
      const kept = new Set(keptUrls(outcome, !!r.composer?.empty));
      revokeAll(made.filter((u) => !kept.has(u)));
      const edits = bufferRef.current;
      const seed =
        seedRef.current?.files === readingFiles
          ? seedRef.current.seed
          : draftSeed({ me: meRef.current, collab: r.collab });
      const withEdits: DraftSeed = {
        ...seed,
        ...(edits.caption !== undefined ? { caption: edits.caption } : {}),
        ...(edits.topic !== undefined ? { topic: edits.topic } : {}),
        ...(edits.location !== undefined ? { location: edits.location } : {}),
        ...(edits.paid !== undefined ? { paid: edits.paid } : {}),
      };
      dispatchCreate({ type: "INSPECTED", outcome, seed: withEdits });
      setTyped({ files: null, patch: {} });
    })();
    return () => {
      cancelled = true;
    };
  }, [readingFiles, readingRef, bufferRef, meRef]);

  const edit = (patch: DraftPatch, view = false) => {
    if (reading && !reading.composer) {
      const files = reading.files;
      setTyped((b) => ({ files, patch: { ...editsFor(b, files), ...patch } }));
      return;
    }
    dispatchCreate({ type: "EDIT", patch, view });
  };

  usePreflight(draft, live);
  const { preparing, making, coverUrl } = useVideoCover({ video, draft, live, layer });
  const { kbOpen, conn } = useComposerPage(barRef);

  // ---- the caption and settings, kept 300 ms after each edit (5.10) ----
  const editing = live && composing ? flow.draft : null;
  useEffect(() => {
    if (!editing) return;
    if (!editing.dirty && !editing.caption.trim()) return;
    const timer = setTimeout(() => saveDraftFields(editing, Date.now(), me.id), 300);
    return () => clearTimeout(timer);
  }, [editing, me.id]);

  // While a fresh pick is read the edits wait in `buffer`. They are saved the same way, 300 ms
  // after each edit and when the composer goes, because Back from reading drops this composer:
  // the next one restores them instead of losing them without a word.
  const typedWhileReading = reading && !reading.composer ? readingEdits(seedDraft, buffer) : null;
  const typedRef = useLatest(typedWhileReading);
  useEffect(() => {
    if (!typedRef.current) return;
    const timer = setTimeout(() => {
      const typed = typedRef.current;
      if (typed) saveDraftFields(typed, Date.now(), meRef.current.id);
    }, 300);
    return () => clearTimeout(timer);
  }, [buffer, typedRef, meRef]);
  useEffect(
    () => () => {
      const typed = typedRef.current;
      if (typed) saveDraftFields(typed, Date.now(), meRef.current.id);
    },
    [typedRef, meRef],
  );

  // The stage under the app bar: the bar darkens and shows a small thumbnail.
  useEffect(() => {
    const el = stageRef.current;
    const root = scrollRef.current;
    if (!el || !root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setStageHidden(!e.isIntersecting), {
      root,
      rootMargin: "-56px 0px 0px 0px",
      threshold: 0,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [media.length, first?.key]);

  // ---- open and leave ----
  // The composer slides up once, when it mounts, and focus moves to its title.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const low = lowTierRef.current;
    titleRef.current?.focus({ preventScroll: true });
    if (!root || typeof root.animate !== "function") return;
    root.animate(
      low
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ transform: "translateY(100%)" }, { transform: "none" }],
      { duration: low ? LOW_TIER_MS : 350, easing: low ? "linear" : EASE_DECEL },
    );
  }, [lowTierRef]);

  // A new draft in a composer that stayed mounted: undo the handoff's fade.
  useEffect(() => {
    exitAnim.current?.cancel();
    exitAnim.current = null;
  }, [draft?.id]);

  // Filmstrip frames go with the composer.
  useEffect(() => {
    const strips = filmstrips.current;
    return () => {
      for (const urls of strips.values()) revokeAll(urls.filter(Boolean));
      strips.clear();
    };
  }, []);

  // ---- the snackbar (S17) ----
  const finishRemovals = (keep?: number) => {
    const inDraft = new Set(mediaUrls(draftRef.current?.media ?? []));
    for (const [id, r] of removed.current) {
      if (id === keep) continue;
      removed.current.delete(id);
      if (r.photo.previewUrl && !inDraft.has(r.photo.previewUrl)) revokeAll([r.photo.previewUrl]);
    }
  };
  const showSnack = (text: string, action?: Snack["action"]) => {
    const id = ++snackSeq.current;
    setSnack({ id, text, action });
    return id;
  };
  const onSnackDone = (id: number, acted: boolean) => {
    setSnack((s) => (s?.id === id ? null : s));
    if (!acted) finishRemovals();
  };
  const finishRef = useLatest(finishRemovals);
  useEffect(() => () => finishRef.current(), [finishRef]);

  // ---- the machine's effects the composer owns: its snackbars and the handoff (CreateFlow runs
  // the picker click, haptics and the guard entry) ----
  const runHandoff = (d: Draft, from: ComposerFrom) => {
    const target = handoffTarget({
      pathname: window.location.pathname,
      from,
      scrollY: window.scrollY,
      innerHeight: window.innerHeight,
    });
    // Home goes to the top at once, under the opaque composer, so the flight measures the posting
    // row where it will stay (a smooth scroll would move it mid-flight).
    if (target.scrollTop && window.scrollY > 0) window.scrollTo({ top: 0, behavior: "auto" });
    const done = () => {
      const cur = getCreateFlow();
      if (cur.s === "handoff" && cur.draft.id === d.id) dispatchCreate({ type: "HANDOFF_DONE" });
    };
    const root = rootRef.current;
    if (root && typeof root.animate === "function") {
      exitAnim.current = root.animate(
        lowTier
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: "translateY(16px)" },
            ],
        {
          duration: lowTier ? LOW_TIER_MS : 250,
          easing: lowTier ? "linear" : EASE_ACCEL,
          fill: "forwards",
        },
      );
    }
    const source = flightSource(stageRef.current, d);
    if (!source) {
      setTimeout(done, lowTier ? LOW_TIER_MS : 250);
      return;
    }
    // The flight copies the source at once; the copy flies, the source goes.
    const flight = flyToUploadTarget(source.el, { lowTier, prefer: target.prefer });
    source.el.remove();
    void flight.finally(() => {
      source.release();
      done();
    });
  };
  const handlers = useLatest({ showSnack, runHandoff });
  useEffect(
    () =>
      onCreateEffect((effect) => {
        if (effect.type === "snack") {
          const note = effect.note;
          handlers.current.showSnack(
            "reason" in note ? rejectionCopy(note).title : pickNoteText(note),
          );
        } else if (effect.type === "shapeSnack") {
          handlers.current.showSnack(t("snack.shape"));
        } else if (effect.type === "handoff")
          handlers.current.runHandoff(effect.draft, effect.from);
      }),
    [handlers],
  );

  // ---- Post (S5-d, S11, S12) ----
  const submit = () => {
    if (!composer || composer.empty || reading) return;
    dispatchCreate({ type: "SUBMIT", needsAck: needsFirstPostAck(me), preparing });
    const after = getCreateFlow();
    if (after.s === "composing" && after.problem) {
      const found = after.problem;
      setFeedback((f) => ({ seq: (f?.seq ?? 0) + 1, problem: found }));
    }
  };
  // A tap made while the media was being prepared goes through once it is ready.
  const submitRef = useLatest(submit);
  const waiting = problem?.code === "preparing";
  useEffect(() => {
    if (waiting && !preparing && !layer) submitRef.current();
  }, [waiting, preparing, layer, submitRef]);

  useEffect(() => {
    const d = draftRef.current;
    if (!feedback || !d) return;
    const view = problemView(feedback.problem, d);
    // Cleared first, so the same message is read out again on a second tap.
    setAlertText("");
    requestAnimationFrame(() => setAlertText(view.message));
    if (!view.error) return;
    const low = lowTierRef.current;
    const box = scrollRef.current;
    const field =
      view.target === "caption"
        ? captionRef.current
        : view.target === "brand"
          ? brandRef.current
          : view.target === "location"
            ? locationRef.current
            : null;
    const scrollEl =
      view.target === "caption"
        ? captionWrapRef.current
        : view.target === "brief"
          ? briefRef.current
          : field;
    const shakeEl =
      view.target === "caption"
        ? helperRef.current
        : view.target === "brief"
          ? briefRef.current
          : (field?.parentElement ?? null);
    scrollToTop(box, scrollEl, PROBLEM_TOP_PX, low);
    shake(shakeEl, low);
    if (view.focus) field?.focus({ preventScroll: true });
  }, [feedback, draftRef, lowTierRef]);

  // ---- the caption's keyboard (S5-b) ----
  useEffect(() => {
    if (!captionFocused || !kbOpen) return;
    scrollToTop(scrollRef.current, captionWrapRef.current, CAPTION_TOP_PX, lowTierRef.current);
  }, [captionFocused, kbOpen, lowTierRef]);

  const insert = (char: "@" | "#") => {
    const el = captionRef.current;
    if (!el || !draft) return;
    const next = insertAtCaret(draft.caption, el.selectionStart, el.selectionEnd, char);
    if (!next) return;
    edit({ caption: next.text });
    requestAnimationFrame(() => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  // ---- links in fields (S5-c), checked after a 300 ms pause ----
  const settledCaption = useSettled(draft?.caption ?? "", 300);
  const settledBrand = useSettled(draft?.paid.brand ?? "", 300);
  const settledLocation = useSettled(draft?.location ?? "", 300);
  const captionMatch =
    problem?.code === "captionLink" ? problem.match : linkMatch(settledCaption ?? "");
  const brandError =
    problem?.code === "paidBrand"
      ? t("paid.missing")
      : (problem?.code === "fieldLink" && problem.field === "brand") ||
          (draft?.paid.on && containsLink(settledBrand))
        ? t("field.linkError")
        : null;
  const locationError =
    (problem?.code === "fieldLink" && problem.field === "location") || containsLink(settledLocation)
      ? t("field.linkError")
      : null;

  // ---- what the screen shows ----
  const freshRead = !!reading && !reading.composer;
  const titleReady = useAfter(freshRead, 150);
  const readingLong = useAfter(!!reading, 800);
  const n = photos.length;
  const shownSlide = Math.max(0, Math.min(slide, n - 1));
  const empty = composer ? composer.empty : !!reading;
  const stageDraft = reading && reading.intent !== "append" ? null : draft;
  const offered =
    !!draft &&
    !!first &&
    !reading &&
    typeMenuOffered({
      media: clip ? "video" : "photos",
      duration: clip?.duration ?? null,
      collab: draft.collab,
      photos: n,
    });
  const title =
    reading && !first ? readingTitle(reading.files, reading.collab) : draft ? titleText(draft) : "";
  // Behind the mixed dialog the kind isn't chosen yet: the title and Post wait as skeletons.
  const mixedOpen = layer === "mixed";
  const postText = mixedOpen
    ? null
    : reading && !first
      ? readingPostLabel(reading.files, reading.collab)
      : draft
        ? postLabel(draft)
        : "";
  const notes = draft && first && !reading ? stageNoteRows(draft, shownSlide) : [];
  const canTrim = videoTools.state === "ok";
  const blocked = !!draft?.collab && typeof draft.preflight === "object";
  const restoredShown =
    !!draft?.restored && clearedRestore !== draft.id && draft.caption.trim() !== "";
  const thumb = first?.type === "photo" ? first.previewUrl : coverUrl;
  const thumbOps = first?.type === "photo" && !first.gif ? opsFor(draft?.edit).ops : [];
  const thumbFilter = thumbOps.length ? cssFilter(thumbOps) : undefined;
  const covered = !!layer;
  // The control that opened a layer (a tool, Cover, the type chip) has focus again when the layer
  // goes (11.5: TalkBack keeps its place). The layer can't do it itself: by the time it mounts the
  // composer behind it is inert and focus has already dropped to the page. Focus is put back when
  // it is on the page or still in the closing layer, never when something in the composer has it.
  const opener = useRef<HTMLElement | null>(null);
  const barWrapRef = useRef<HTMLDivElement>(null);
  const rememberOpener = () => {
    if (covered) return;
    const el = typeof document === "undefined" ? null : document.activeElement;
    opener.current = el instanceof HTMLElement && el !== document.body ? el : null;
  };
  useEffect(() => {
    if (covered) return;
    const el = opener.current;
    opener.current = null;
    if (!el?.isConnected) return;
    const now = document.activeElement;
    const inComposer =
      !!now && (!!scrollRef.current?.contains(now) || !!barWrapRef.current?.contains(now));
    if (!inComposer) el.focus({ preventScroll: true });
  }, [covered]);
  // The aspect or type menu hangs over the stage (create-v3 1.4 item 4).
  const menuOpen = layer === "aspectMenu" || layer === "typeMenu";
  // What posts: a trim or Sound off changes the size (create-v3 5.7).
  const postBytes = clip && draft ? editedBytes(draft) : 0;
  const dataLine =
    clip && draft && showDataLine(postBytes, conn)
      ? {
          size: formatSize(postBytes),
          about: videoEdited(draft),
          waitForWifi: draft.waitForWifi,
          onWait: (on: boolean) => {
            saveWifiOnly(on);
            edit({ waitForWifi: on }, true);
          },
        }
      : null;

  const openLayer = (l: StageLayer | "typeMenu" | "toolsInfo", el: HTMLElement | null) => {
    // The cover is being made from the one video: the cover picker and the preview wait for it.
    if ((l === "cover" || l === "preview") && clip && preparing) return;
    if (l === "typeMenu" || l === "aspectMenu") setAnchor(anchorOf(el));
    rememberOpener();
    dispatchCreate({ type: "OPEN_LAYER", layer: l });
  };
  const closeLayer = () => dispatchCreate({ type: "CLOSE_LAYER" });
  /** "Trim to 1:30" (create-v3 5.7): a Reel of the first 90 s, on Edit › Trim. */
  const trimToReel = (from: "note" | "typeMenu" | "card") => {
    if (clip && preparing) return;
    rememberOpener();
    dispatchCreate({ type: "TRIM_TO_REEL", from });
  };
  const pickForStage = () =>
    dispatchCreate({ type: "PICK", intent: draft?.collab ? "brand" : "upload" });

  // From Collabs itself the flow just closes; from home, Collabs opens over the page under it.
  const leaveToCollabs = () =>
    leaveCreateThen(() => {
      if (window.location.pathname !== "/collaborations") void navigate({ to: "/collaborations" });
    });

  // The Edit layer's chunk, fetched in idle time once there are photos to edit, or a video this
  // phone can trim.
  const hasPhotos = photos.length > 0 || canTrim;
  useEffect(() => {
    if (!EDIT_TOOLS || !hasPhotos) return;
    const timer = setTimeout(() => void loadEditLayer().catch(() => {}), 1000);
    return () => clearTimeout(timer);
  }, [hasPhotos]);

  /**
   * Crop › Rotate (create-v3 5.6): a new preview of the photo at `rotation` (100 to 400 ms, the
   * button spins meanwhile), then ROTATE swaps it in. A failure leaves the photo as it was.
   */
  const rotatePhoto = async (photo: PickedPhoto, rotation: Rotation) => {
    if (rotating) return;
    setRotating(photo.key);
    try {
      const decoded = await decodePreview(photo.file, previewWidth(), rotation);
      const url = decoded.preview ? URL.createObjectURL(decoded.preview) : null;
      dispatchCreate({
        type: "ROTATE",
        key: photo.key,
        rotation,
        width: decoded.width,
        height: decoded.height,
        previewUrl: url,
        black: decoded.black,
      });
    } catch {
      // The photo stays as it was.
    } finally {
      setRotating(null);
    }
  };

  const removePhoto = (i: number) => {
    if (!draft) return;
    const photo = draft.media[i];
    if (!photo || photo.type !== "photo" || n < 2) return;
    edit({ media: draft.media.filter((_, k) => k !== i) });
    if (shownSlide >= n - 1) setSlide(Math.max(0, n - 2));
    finishRemovals();
    const id = showSnack(t("snack.removed"), {
      label: t("snack.undo"),
      run: () => {
        const cur = draftRef.current;
        removed.current.delete(id);
        if (!cur) return;
        const back = [...cur.media];
        back.splice(Math.min(i, back.length), 0, photo);
        dispatchCreate({ type: "EDIT", patch: { media: back } });
      },
    });
    removed.current.set(id, { photo, index: i });
  };

  const movePhoto = (from: number, to: number) => {
    if (!draft || from === to) return;
    edit({ media: moveItem(draft.media, from, to) });
    if (shownSlide === from) setSlide(to);
    setStatusText(t("strip.moved", { i: from + 1, j: to + 1, n }));
  };

  if (!draft) return null;

  const brief = draft.collab ? collabBrief(draft.collab, draft.kind, me.handle) : null;
  const barClass = cn(
    "absolute inset-0 border-b border-hairline bg-surface transition-opacity duration-150 motion-reduce:transition-none",
    stageHidden ? "opacity-100" : "opacity-0",
  );

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="composer-title"
      // Escape is the keyboard's back, once each layer and dialog has had its own.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || layer) return;
        e.preventDefault();
        dispatchCreate({ type: "BACK" });
      }}
      className="fixed inset-0 z-[70] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-background"
    >
      <div
        ref={scrollRef}
        inert={covered}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <header className="sticky top-0 z-10 flex h-14 items-center bg-background">
          <div aria-hidden className={barClass} />
          <button
            type="button"
            aria-label={t("composer.back.a11y")}
            onClick={() => dispatchCreate({ type: "BACK" })}
            className={cn(
              "relative ml-1 grid h-12 w-12 place-items-center rounded-full",
              FOCUS,
              STATE_LAYER,
            )}
          >
            <ArrowLeft className="h-6 w-6" aria-hidden />
          </button>
          <h1
            ref={titleRef}
            id="composer-title"
            tabIndex={-1}
            className="relative min-w-0 max-w-[274px] outline-none"
          >
            {(freshRead && !titleReady) || mixedOpen ? (
              <span
                aria-hidden
                className="block h-[18px] w-[120px] rounded-sm bg-surface-elevated"
              />
            ) : offered ? (
              <button
                ref={titleBtnRef}
                type="button"
                aria-label={titleA11y(draft.kind)}
                aria-haspopup="menu"
                aria-expanded={layer === "typeMenu"}
                onClick={(e) => openLayer("typeMenu", e.currentTarget)}
                className={cn(
                  "relative flex min-h-12 max-w-full items-center gap-1 rounded-lg px-1 font-display text-lg font-bold leading-6",
                  FOCUS,
                  STATE_LAYER,
                )}
              >
                <span key={title} className="truncate duration-150 animate-in fade-in-0">
                  {title}
                </span>
                <ChevronDown className="h-[18px] w-[18px] shrink-0" aria-hidden />
              </button>
            ) : (
              <span
                key={title}
                className="block truncate px-1 font-display text-lg font-bold leading-6 duration-150 animate-in fade-in-0"
              >
                {title}
              </span>
            )}
          </h1>
          {stageHidden && thumb && (
            <button
              type="button"
              aria-label={t("title.top.a11y")}
              onClick={() =>
                scrollRef.current?.scrollTo({ top: 0, behavior: lowTier ? "auto" : "smooth" })
              }
              className={cn(
                "relative ml-auto mr-2 grid h-12 w-12 place-items-center rounded-lg duration-150 animate-in fade-in-0",
                FOCUS,
                STATE_LAYER,
              )}
            >
              <img
                src={thumb}
                alt=""
                className="h-10 w-8 rounded-[8px] object-cover"
                style={{ filter: thumbFilter }}
              />
            </button>
          )}
        </header>

        {brief && draft.collab && (
          <div
            ref={briefRef}
            className={cn(
              "relative mx-4 mb-3 mt-2 rounded-xl bg-surface px-4 py-3 ring-1 ring-inset",
              blocked ? "ring-warning/40" : "ring-hairline",
            )}
          >
            <p className={cn(EYEBROW, "flex items-center gap-1.5")}>
              <Lock className="h-3.5 w-3.5" aria-hidden />
              {brief.eyebrow}
            </p>
            <p className="mt-1 text-[15px] font-semibold leading-5">{brief.line}</p>
            {blocked ? (
              <>
                <p className="mt-0.5 flex gap-2 text-[13px] leading-[18px] text-muted-foreground">
                  <span
                    aria-hidden
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
                  />
                  {collabUnfunded(draft.collab)}
                </p>
                <button
                  type="button"
                  onClick={leaveToCollabs}
                  className={cn(
                    "relative -ml-1 mt-1 inline-flex h-10 items-center rounded-sm px-1 text-sm font-semibold text-primary",
                    FOCUS,
                    STATE_LAYER,
                  )}
                >
                  {t("brief.back")}
                </button>
              </>
            ) : (
              <>
                <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
                  {brief.meta}
                </p>
                {EDIT_TOOLS && photos.length > 0 && (
                  <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
                    {t("brief.sameFile", { brand: brandOf(draft.collab) })}
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <div className={brief ? "" : "mt-2"}>
          <MediaStage
            draft={stageDraft}
            readingFiles={
              reading && reading.intent !== "append" ? reading.files : layer === "mixed" ? [] : null
            }
            empty={empty && !reading}
            card={composer?.card ?? null}
            slide={shownSlide}
            onSlide={setSlide}
            video={video}
            videoHere={layer !== "cover" && layer !== "preview" && !(layer === "edit" && !!clip)}
            canPlay={!layer && !preparing}
            preparing={making}
            lowTier={lowTier}
            menu={menuOpen ? layer : null}
            boxRef={stageRef}
            onOpen={openLayer}
            onPick={pickForStage}
            onGifShape={() => showSnack(t("aspect.gif"))}
            onTrimToReel={canTrim && cardClip ? () => trimToReel("card") : undefined}
          />
        </div>

        {reading && readingLong && (
          <p className="mx-4 mt-2 text-[13px] leading-[18px] text-muted-foreground">
            {reading.files.some((f) => f.type.startsWith("video/"))
              ? t("reading.video")
              : t("reading.photos", { n: reading.files.length })}
          </p>
        )}

        {notes.length > 0 && (
          <ul inert={menuOpen} className={cn("mx-4 mt-2 space-y-1", asideWhen(menuOpen))}>
            {notes.map((note) => (
              <li
                key={note.text}
                className="flex gap-1.5 text-[13px] leading-[18px] text-muted-foreground"
              >
                <Info className="mt-px h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0">
                  {/* Three lines: Home's carousel note (where Home's frame is, the post, Crop) needs
                      them at 360 px; two cut its "Tap Crop to choose the part." */}
                  <span className="line-clamp-3">{note.text}</span>
                  {note.trimToReel && canTrim && (
                    // A text button inline with the note; the pseudo-element makes its hit area
                    // 48 px tall without moving the line.
                    <button
                      type="button"
                      aria-label={t("note.trimToReel.a11y")}
                      onClick={() => trimToReel("note")}
                      className={cn(
                        "relative mt-0.5 inline-flex items-center gap-1 font-semibold text-primary before:absolute before:-inset-x-2 before:-inset-y-[15px] before:content-['']",
                        FOCUS,
                      )}
                    >
                      <Scissors className="h-3.5 w-3.5" aria-hidden />
                      {t("note.trimToReel")}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        {EDIT_TOOLS && first && !reading && (
          <div inert={menuOpen} className={cn("mt-3", asideWhen(menuOpen))}>
            <ToolsRow
              draft={draft}
              slide={shownSlide}
              coverUrl={coverUrl}
              video={videoTools}
              onTool={(tab) => {
                // The video's cover is being made from the one video: Trim and Sound wait for it.
                if (clip && preparing) return;
                rememberOpener();
                dispatchCreate({ type: "EDIT_OPEN", tab });
              }}
              onCover={() => openLayer("cover", null)}
              onPreview={() => openLayer("preview", null)}
              onGif={() => showSnack(t("tools.gif"))}
              onInfo={() => openLayer("toolsInfo", null)}
            />
          </div>
        )}

        {photos.length > 0 && (
          <div className="mt-3">
            <SlideStrip
              photos={photos}
              draft={draft}
              ratio={draftPhotoRatio(draft)}
              selected={shownSlide}
              adding={reading?.intent === "append"}
              lowTier={lowTier}
              onSelect={setSlide}
              onRemove={removePhoto}
              onMove={movePhoto}
              onAdd={() => dispatchCreate({ type: "PICK", intent: "append" })}
            />
          </div>
        )}

        <div ref={captionWrapRef} className="mt-5">
          <CaptionField
            value={draft.caption}
            onChange={(caption) => edit({ caption })}
            linkMatch={captionMatch}
            restored={restoredShown}
            onClearRestored={() => {
              setClearedRestore(draft.id);
              edit({ caption: "", location: null, paid: { on: false, brand: "" } });
            }}
            fieldRef={captionRef}
            helperRef={helperRef}
            onFocus={() => {
              setCaptionFocused(true);
              requestAnimationFrame(() =>
                scrollToTop(scrollRef.current, captionWrapRef.current, CAPTION_TOP_PX, lowTier),
              );
            }}
            onBlur={() => setCaptionFocused(false)}
          />
        </div>

        <div className="mt-6">
          <PostSettings
            draft={draft}
            you={me.handle}
            firstTopic={draft.topic}
            city={me.city}
            onEdit={(patch) => edit(patch)}
            brandRef={brandRef}
            locationRef={locationRef}
            brandError={brandError}
            locationError={locationError}
          />
        </div>

        <footer className="mt-6 px-4 text-center text-[13px] leading-[18px] text-muted-foreground">
          <p className="flex items-center justify-center gap-1.5">
            <Globe2 className="h-4 w-4 shrink-0" aria-hidden />
            {t("footer.public")}
          </p>
          <p className="mt-2">
            {t("footer.guidelines")}{" "}
            {/* The pseudo-element gives the inline link a 48 px tall hit area without moving it. */}
            <GuidelinesLink
              className={cn(
                "relative font-semibold text-foreground underline underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-4 before:content-['']",
                FOCUS,
              )}
            >
              {t("footer.guidelinesLink")}
            </GuidelinesLink>
          </p>
        </footer>
        <div
          aria-hidden
          style={{ height: "calc(var(--create-bar-h, 96px) + 24px + var(--kb, 0px))" }}
        />
      </div>

      <div ref={barWrapRef} inert={covered}>
        <ActionBar
          label={postText}
          disabled={!composer || composer.empty || !!reading}
          preparing={problem?.code === "preparing"}
          keyboard={kbOpen && captionFocused}
          dataLine={dataLine}
          lowTier={lowTier}
          barRef={barRef}
          onPost={submit}
          onInsert={insert}
        />
      </div>

      <Snackbar
        snack={snack}
        bottom="calc(var(--kb, 0px) + var(--create-bar-h, 96px) + 8px)"
        lowTier={lowTier}
        onDone={onSnackDone}
      />

      <TypeMenu
        open={layer === "typeMenu"}
        draft={draft}
        anchor={anchor}
        lowTier={lowTier}
        onPick={(kind) => {
          if (kind !== draft.kind) edit({ kind });
          closeLayer();
        }}
        onTrimToReel={canTrim ? () => trimToReel("typeMenu") : undefined}
        onReplace={() => dispatchCreate({ type: "PICK", intent: "replace" })}
        onClose={closeLayer}
      />
      <AspectMenu
        open={layer === "aspectMenu"}
        aspect={draft.aspect}
        anchor={anchor}
        lowTier={lowTier}
        carouselRatio={
          FEED_FRAMES && photos.length > 1 ? ratioName(postRatio("original", photos[0])) : null
        }
        onPick={(aspect) => {
          // The machine refits each crop at 4:5 or 1:1 and drops them all at Original, which
          // keeps every photo whole (FEED_FRAMES); before, any choice reset them.
          if (aspect !== draft.aspect) edit(FEED_FRAMES ? { aspect } : { aspect, crops: {} });
          closeLayer();
        }}
        onClose={closeLayer}
      />
      {(photos.length > 0 || (VIDEO_TRIM && EDIT_TOOLS && !!clip)) &&
        (EDIT_TOOLS ? (
          (layer === "edit" || editMounted) && (
            <Suspense fallback={null}>
              <EditLayer
                open={layer === "edit"}
                draft={draft}
                tab={composer?.editTab ?? "crop"}
                startSlide={shownSlide}
                lowTier={lowTier}
                rotating={rotating}
                onTab={(tab) => dispatchCreate({ type: "EDIT_TAB", tab })}
                onLook={(look) => dispatchCreate({ type: "SET_LOOK", look })}
                onStrength={(n) => dispatchCreate({ type: "SET_STRENGTH", n })}
                onLight={(tool, value) => dispatchCreate({ type: "SET_LIGHT", tool, value })}
                onResetLight={() => dispatchCreate({ type: "RESET_LIGHT" })}
                onEdit={(patch) => edit(patch)}
                onRotate={(photo, rotation) => void rotatePhoto(photo, rotation)}
                onClose={closeLayer}
                video={
                  clip
                    ? {
                        facts: videoTools.state === "ok" ? videoTools.facts : null,
                        element: video,
                        strips: filmstrips.current,
                        onTrim: (r) => dispatchCreate({ type: "SET_TRIM", ...r }),
                        onMute: (on) => dispatchCreate({ type: "SET_MUTE", on }),
                      }
                    : undefined
                }
              />
            </Suspense>
          )
        ) : (
          <AdjustLayer
            open={layer === "edit"}
            draft={draft}
            startSlide={shownSlide}
            lowTier={lowTier}
            onEdit={(patch) => edit(patch)}
            onClose={closeLayer}
          />
        ))}
      {clip?.previewable && (
        <CoverPicker
          open={layer === "cover"}
          draft={draft}
          video={video}
          coverUrl={coverUrl}
          strips={filmstrips.current}
          lowTier={lowTier}
          onTime={(at) => edit({ coverAt: at })}
          onClose={closeLayer}
        />
      )}
      {first && (
        <FullPreview
          open={layer === "preview"}
          draft={draft}
          me={me}
          slide={shownSlide}
          video={video}
          lowTier={lowTier}
          onClose={closeLayer}
        />
      )}
      {clip && (
        <ToolsInfoSheet
          open={layer === "toolsInfo"}
          reason={videoTools.state === "missing" ? videoTools.reason : null}
          need={videoTools.state === "missing" ? videoTools.need : undefined}
          lowTier={lowTier}
          onClose={closeLayer}
        />
      )}
      <DiscardSheet
        open={layer === "discard"}
        noun={draftNoun(draft)}
        lowTier={lowTier}
        onDiscard={() => dispatchCreate({ type: "DISCARD" })}
        onKeep={() => dispatchCreate({ type: "KEEP_EDITING" })}
      />
      <FirstPostAck
        open={layer === "ack"}
        lowTier={lowTier}
        onOk={() => {
          saveFirstPostAck();
          dispatchCreate({ type: "ACK_OK" });
        }}
        onCancel={closeLayer}
      />

      <div aria-live="assertive" className="sr-only">
        {alertText}
      </div>
      <div aria-live="polite" className="sr-only">
        {statusText}
      </div>
    </div>
  );
}

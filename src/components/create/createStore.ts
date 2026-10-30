// The create flow's store: one module-level state run through the pure machine (createMachine.ts),
// read with `useCreate()`. It runs the effects that are data (track, the pending flag, the saved
// draft, revoking object URLs, handing the draft to the upload manager) and passes every effect to
// the UI's listeners (`onCreateEffect`), which own the rest: clicking the picker input inside the
// tap, haptics, the snackbar, the back stack's guard entry and the handoff flight.
//
// `isCreateActive()` / `useCreateActive()` tell the feed (autoplay) and the normaliser that the
// flow is open; `isUploadBusy()` / `useUploadBusy()` add an upload that is working now (5.9).
import { useSyncExternalStore } from "react";
import { track } from "@/lib/analytics/track";
import {
  clearSavedDraft,
  draftSeed,
  recoveryBanner,
  takePending,
  writePending,
} from "@/lib/create/persist";
import { mediaUrls } from "@/lib/create/validatePicked";
import { uploadActions, uploads } from "@/lib/upload/manager";
import {
  CLOSED,
  step,
  type CreateEffect,
  type CreateEvent,
  type MachineEnv,
} from "./createMachine";
import { PLUS_HOLD_TO_UPLOAD } from "./flags";
import type { CollabContext, CreateMe, Flow } from "./types";

/** If the UI never reports the end of the handoff flight, the flow closes after this long. */
export const HANDOFF_FALLBACK_MS = 1200;

let flow: Flow = CLOSED;
let env: MachineEnv = { me: null, holdToUpload: PLUS_HOLD_TO_UPLOAD };
const listeners = new Set<() => void>();
const effectListeners = new Set<(effect: CreateEffect) => void>();

function notify() {
  listeners.forEach((l) => l());
}

function revokeAll(urls: string[]) {
  for (const u of urls) {
    try {
      URL.revokeObjectURL(u);
    } catch {
      // Already revoked.
    }
  }
}

/** The effects the store owns. The rest reach the UI through `onCreateEffect`. */
function runOwnEffect(effect: CreateEffect) {
  switch (effect.type) {
    case "track":
      track(effect.event, effect.props);
      return;
    case "pending":
      writePending(effect.value, Date.now(), env.me?.id ?? null);
      return;
    case "clearSavedDraft":
      clearSavedDraft();
      return;
    case "revoke":
      revokeAll(effect.urls);
      return;
    case "enqueue":
      uploadActions.enqueue({
        draft: effect.draft,
        wasFirstPost: effect.firstPost,
        creatorName: effect.creatorName,
        ownerId: effect.ownerId,
      });
      return;
    case "handoff": {
      const draftId = effect.draft.id;
      setTimeout(() => {
        if (flow.s === "handoff" && flow.draft.id === draftId) {
          dispatchCreate({ type: "HANDOFF_DONE" });
        }
      }, HANDOFF_FALLBACK_MS);
      return;
    }
    default:
      return;
  }
}

/** The flow's current state. */
export function getCreateFlow(): Flow {
  return flow;
}

export function subscribeCreate(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Sends an event through the machine. Effects run synchronously, so an `openPicker` listener
 * clicks the input inside the same tap.
 */
export function dispatchCreate(event: CreateEvent): void {
  const next = step(flow, event, env);
  const changed = next.flow !== flow;
  flow = next.flow;
  for (const effect of next.effects) {
    runOwnEffect(effect);
    effectListeners.forEach((l) => {
      try {
        l(effect);
      } catch {
        // A UI listener's failure never blocks the flow.
      }
    });
  }
  if (changed) notify();
}

/**
 * Listens for the flow's effects. The UI handles `openPicker` (click the matching hidden input),
 * `haptic`, `snack`, `armGuard` (the back stack) and `handoff` (fly, then HANDOFF_DONE).
 */
export function onCreateEffect(listener: (effect: CreateEffect) => void): () => void {
  effectListeners.add(listener);
  return () => effectListeners.delete(listener);
}

/** Tells the machine who is signed in and whether holding + opens the picker (PLUS_HOLD_TO_UPLOAD). */
export function setCreateEnv(patch: Partial<MachineEnv>): void {
  env = { ...env, ...patch };
}

/** The signed-in creator the flow was last told about, or null. */
export function getCreateMe(): CreateMe | null {
  return env.me;
}

/** The flow's state, re-rendering on every change. */
export function useCreate(): Flow {
  return useSyncExternalStore(subscribeCreate, getCreateFlow, () => CLOSED);
}

/** Whether the flow is open (feed autoplay pauses, 2.5). */
// The composer's app bar: whether it shows its scrolled surface (the status bar follows it).
let appBar = false;
const appBarListeners = new Set<() => void>();

/** The composer scrolled past its stage (true) or back to it, or closed (false). */
export function setComposerAppBar(on: boolean): void {
  if (on === appBar) return;
  appBar = on;
  appBarListeners.forEach((l) => l());
}

/** Whether the composer's app bar shows its scrolled surface (themeFor's `appBar`). */
export function useComposerAppBar(): boolean {
  return useSyncExternalStore(
    (listener) => {
      appBarListeners.add(listener);
      return () => appBarListeners.delete(listener);
    },
    () => appBar,
    () => false,
  );
}

export function isCreateActive(): boolean {
  return flow.s !== "closed";
}

export function useCreateActive(): boolean {
  return useSyncExternalStore(subscribeCreate, isCreateActive, () => false);
}

/** How the flow is opened from outside it. */
export type OpenCreateOptions =
  | { source?: "fab" }
  | { source: "hold" }
  /** Collabs' Upload: an empty composer for the booking, with its picker in the same tap. */
  | { source: "collab"; collab: CollabContext };

/** Opens the flow: the launcher (+), the launcher with the picker (hold), or a booking's composer. */
export function openCreate(opts: OpenCreateOptions = {}): void {
  if (opts.source === "collab") {
    const seed = draftSeed({ me: env.me ?? { niche: null }, collab: opts.collab });
    dispatchCreate({ type: "OPEN", source: "collab", collab: opts.collab, seed });
    return;
  }
  dispatchCreate({ type: "OPEN", source: opts.source === "hold" ? "hold" : "fab" });
}

/** Closes the flow at once (a route change; no history work). */
export function closeCreate(): void {
  dispatchCreate({ type: "CLOSE" });
}

/** Whose session the boot ran for: undefined before it ran, null when there was none to read. */
let bootedFor: string | null | undefined;

/**
 * On AppShell mount, once the session is known: the signed-in creator's upload summary comes back
 * (a post cut off by Android closing the app shows as failed), and a picker or camera they had
 * open opens the launcher with its recovery banner (S1-e). Runs once per page load for a creator.
 * With no session (signed out, or its refresh failed offline) the summary and the pending pick
 * wait: call it again when the creator's session is known, and they come back then.
 */
export function bootCreate(): void {
  const owner = env.me?.id ?? null;
  if (bootedFor !== undefined && (bootedFor !== null || owner === null)) return;
  bootedFor = owner;
  uploadActions.restore(owner);
  if (!owner) return;
  const pending = takePending(Date.now(), owner);
  if (pending && flow.s === "closed") {
    dispatchCreate({ type: "OPEN", source: "recovery", banner: recoveryBanner(pending) });
  }
}

/** "Edit post" on a failed job: the composer with its draft, the job gone. */
export function editUpload(jobId: string): void {
  const draft = uploadActions.takeDraft(jobId);
  if (draft) dispatchCreate({ type: "OPEN", source: "edit", draft });
}

/**
 * "Choose another file" or "Choose {video} again" on a failed job: the same kind of picker, in the
 * same tap, and the caption comes back from the saved draft (S5-k). Call it from the button's tap.
 */
export function chooseAgain(jobId: string): void {
  const job = uploadActions.getJobs().find((j) => j.id === jobId);
  // createPost was sent and the server hasn't said whether the post is live: posting it again
  // would make a second post (the tray offers only Discard until it knows).
  if (!job || job.createSent) return;
  // The old media is not reused: its object URLs go.
  const old = uploadActions.takeDraft(jobId);
  if (old) revokeAll(mediaUrls(old.media));
  else uploadActions.dismiss(jobId);
  if (job.collab) {
    openCreate({ source: "collab", collab: job.collab });
    return;
  }
  const intent = job.intent === "record" || job.intent === "photo" ? job.intent : "upload";
  dispatchCreate({ type: "OPEN", source: "again", intent });
}

/**
 * Whether the flow is open or an upload is using the network or the CPU now (feed reels and the
 * normaliser pause, 2.5 and 5.9). A paused post, or one waiting for a connection or Wi-Fi, uses
 * neither, so the feed plays on.
 */
export function isUploadBusy(): boolean {
  return isCreateActive() || uploadActions.hasWorkingJob();
}

/** Calls `listener` whenever the busy state may have changed; returns the unsubscribe. */
export function subscribeUploadBusy(listener: () => void): () => void {
  const offFlow = subscribeCreate(listener);
  const offJobs = uploads()?.subscribe(listener) ?? (() => {});
  return () => {
    offFlow();
    offJobs();
  };
}

export function useUploadBusy(): boolean {
  return useSyncExternalStore(subscribeUploadBusy, isUploadBusy, () => false);
}

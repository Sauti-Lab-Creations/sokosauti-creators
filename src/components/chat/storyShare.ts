// Sharing a story (creators-social SPEC §6.3, §7): the add screen hands the pick and its caption
// here and returns to Chat at once; the upload goes on in your tray slot ("Sharing…" with a line
// round the tile, then "Added", or "Not shared" with Try again and Discard, the file kept in
// memory). One store, so every + (the tray's, the Add story tile, and later the viewer's Add) and
// the tray see the same share. The upload is today's: `<uid>/stories/<Date.now()>.<ext>` in
// `creator-media`, validateUploadedMedia, the public URL, createStory (now with the caption).
// A share belongs to the account that started it: another account signed in on the same tab
// never sees it, retries it or publishes it (`endShareSession`, `useStoryShare(userId)`).
import { useSyncExternalStore } from "react";

export const STORY_MAX_BYTES = 40 * 1024 * 1024;
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic"]);
const VIDEO_EXT = new Set(["mp4", "webm", "mov", "m4v"]);

export type StoryPick = { ext: string; mediaType: "image" | "video" };

/** Today's checks on a picked file: its extension, then 40 MB. */
export function checkStoryFile(file: {
  name: string;
  size: number;
}): StoryPick | { error: "file.type" | "file.size" } {
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  const video = VIDEO_EXT.has(ext);
  if (!IMAGE_EXT.has(ext) && !video) return { error: "file.type" };
  if (file.size > STORY_MAX_BYTES) return { error: "file.size" };
  return { ext, mediaType: video ? "video" : "image" };
}

/** Where a story's file goes (unchanged): the uploader's own folder, which validation requires. */
export const storyPath = (userId: string, ext: string, now = Date.now()) =>
  `${userId}/stories/${now}.${ext === "jpeg" ? "jpg" : ext}`;

export type SharePhase = "idle" | "sharing" | "failed" | "added";

export type ShareState = {
  phase: SharePhase;
  /** The account that started the share; nobody else sees, retries or publishes it. */
  userId: string | null;
  /** 0–100: the steps done (upload, check, publish); see `shareStory`. */
  progress: number;
  previewUrl: string | null;
  mediaType: "image" | "video";
  /** Kept for Try again. */
  file: File | null;
  ext: string;
  caption: string;
};

const IDLE: ShareState = {
  phase: "idle",
  userId: null,
  progress: 0,
  previewUrl: null,
  mediaType: "image",
  file: null,
  ext: "",
  caption: "",
};

let state: ShareState = IDLE;
const listeners = new Set<() => void>();
/** Bumped when a session ends: a share still running then drops its outcome. */
let generation = 0;
/** Stops watching the session (installed while a share holds a file). */
let unwatch: (() => void) | null = null;

function set(patch: Partial<ShareState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const read = () => state;

/** The share as `userId` may see it: someone else's share (or none signed in) reads as idle. */
export const shareFor = (s: ShareState, userId: string | null | undefined): ShareState =>
  s.phase !== "idle" && s.userId && s.userId === userId ? s : IDLE;

export function useStoryShare(userId: string | null | undefined): ShareState {
  // Shares run in the browser only, so the server's state is always idle; reading the same store
  // for both keeps a render after a share (a test's static markup, a late hydration) true.
  return shareFor(useSyncExternalStore(subscribe, read, read), userId);
}

function reset() {
  if (state.previewUrl) revoke(state.previewUrl);
  unwatch?.();
  unwatch = null;
  state = IDLE;
  listeners.forEach((l) => l());
}

/**
 * The session ended (sign-out, disable, delete, or another account signed in on this tab): the
 * share and its file are forgotten, and one still running keeps no outcome, so the next account
 * never sees, retries or publishes it.
 */
export function endShareSession() {
  generation += 1;
  reset();
}

/** What a share needs from the page: the signed-in user, storage and the two server functions. */
export type ShareDeps = {
  userId: string;
  upload: (path: string, file: File) => Promise<void>;
  publicUrl: (path: string) => string;
  validate: (path: string) => Promise<unknown>;
  create: (input: {
    media_url: string;
    media_type: "image" | "video";
    caption?: string;
  }) => Promise<unknown>;
  /** The story is live: refresh the tray. */
  done: () => void;
  /**
   * Calls back with the signed-in user's id whenever the session changes (null when signed out);
   * returns a stop function. A change away from `userId` ends the share (`endShareSession`).
   */
  watchSession?: (onChange: (userId: string | null) => void) => () => void;
};

/**
 * supabase-js gives no upload progress, so the line follows the steps: it eases toward 60 % while
 * the file uploads, then 70 % uploaded, 85 % checked, 100 % published.
 */
export async function shareStory(
  pick: { file: File; ext: string; mediaType: "image" | "video"; previewUrl: string },
  caption: string,
  deps: ShareDeps,
): Promise<boolean> {
  if (state.phase === "sharing" || !deps.userId) return false;
  if (state.previewUrl && state.previewUrl !== pick.previewUrl) revoke(state.previewUrl);
  const mine = generation;
  const current = () => mine === generation;
  set({
    phase: "sharing",
    userId: deps.userId,
    progress: 6,
    previewUrl: pick.previewUrl,
    mediaType: pick.mediaType,
    file: pick.file,
    ext: pick.ext,
    caption,
  });
  if (!unwatch && deps.watchSession) {
    const owner = deps.userId;
    unwatch = deps.watchSession((userId) => {
      if (userId !== owner && state.userId === owner) endShareSession();
    });
  }
  const creep = setInterval(() => {
    if (current() && state.phase === "sharing" && state.progress < 60) {
      set({ progress: Math.min(60, state.progress + (60 - state.progress) * 0.1) });
    }
  }, 250);
  try {
    const path = storyPath(deps.userId, pick.ext);
    await deps.upload(path, pick.file);
    clearInterval(creep);
    if (!current()) return false;
    set({ progress: 70 });
    await deps.validate(path);
    if (!current()) return false;
    set({ progress: 85 });
    await deps.create({
      media_url: deps.publicUrl(path),
      media_type: pick.mediaType,
      ...(caption ? { caption } : {}),
    });
    if (!current()) return false;
    set({ phase: "added", progress: 100, file: null });
    deps.done();
    setTimeout(() => {
      if (current() && state.phase === "added") reset();
    }, 2000);
    return true;
  } catch (error) {
    console.error("[story share]", error);
    if (current()) set({ phase: "failed" });
    return false;
  } finally {
    clearInterval(creep);
  }
}

/** Try again with the same file and caption. */
export function retryShare(deps: ShareDeps): Promise<boolean> {
  const { file, ext, mediaType, previewUrl, caption, phase, userId } = state;
  if (phase !== "failed" || !file || !previewUrl || userId !== deps.userId) {
    return Promise.resolve(false);
  }
  return shareStory({ file, ext, mediaType, previewUrl }, caption, deps);
}

/** Forget a failed share. */
export function discardShare() {
  if (state.phase === "sharing") return;
  reset();
}

function revoke(url: string) {
  if (url.startsWith("blob:")) URL.revokeObjectURL(url);
}

// "Add to your story" from anywhere (the viewer's + Add, step 3): the tray opens the picker.
const addListeners = new Set<() => void>();
export function requestAddStory() {
  addListeners.forEach((l) => l());
}
export function onAddStoryRequest(listener: () => void): () => void {
  addListeners.add(listener);
  return () => {
    addListeners.delete(listener);
  };
}

/** Tests only: back to nothing shared. */
export function resetShareForTests() {
  generation += 1;
  unwatch = null;
  state = IDLE;
  listeners.forEach((l) => l());
}

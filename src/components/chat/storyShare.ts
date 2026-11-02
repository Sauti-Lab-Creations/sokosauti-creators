// Sharing a story (creators-social SPEC §6.3, §7): the add screen hands the pick and its caption
// here and returns to Chat at once; the upload goes on in your tray slot ("Sharing…" with a line
// round the tile, then "Added", or "Not shared" with Try again and Discard, the file kept in
// memory). One store, so every + (the tray's, the Add story tile, and later the viewer's Add) and
// the tray see the same share. The upload is today's: `<uid>/stories/<Date.now()>.<ext>` in
// `creator-media`, validateUploadedMedia, the public URL, createStory (now with the caption).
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
  progress: 0,
  previewUrl: null,
  mediaType: "image",
  file: null,
  ext: "",
  caption: "",
};

let state: ShareState = IDLE;
const listeners = new Set<() => void>();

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

export function useStoryShare(): ShareState {
  // Shares run in the browser only, so the server's state is always idle; reading the same store
  // for both keeps a render after a share (a test's static markup, a late hydration) true.
  return useSyncExternalStore(subscribe, read, read);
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
  if (state.phase === "sharing") return false;
  if (state.previewUrl && state.previewUrl !== pick.previewUrl) revoke(state.previewUrl);
  set({
    phase: "sharing",
    progress: 6,
    previewUrl: pick.previewUrl,
    mediaType: pick.mediaType,
    file: pick.file,
    ext: pick.ext,
    caption,
  });
  const creep = setInterval(() => {
    if (state.phase === "sharing" && state.progress < 60) {
      set({ progress: Math.min(60, state.progress + (60 - state.progress) * 0.1) });
    }
  }, 250);
  try {
    const path = storyPath(deps.userId, pick.ext);
    await deps.upload(path, pick.file);
    clearInterval(creep);
    set({ progress: 70 });
    await deps.validate(path);
    set({ progress: 85 });
    await deps.create({
      media_url: deps.publicUrl(path),
      media_type: pick.mediaType,
      ...(caption ? { caption } : {}),
    });
    set({ phase: "added", progress: 100, file: null });
    deps.done();
    setTimeout(() => {
      if (state.phase !== "added") return;
      if (state.previewUrl) revoke(state.previewUrl);
      state = IDLE;
      listeners.forEach((l) => l());
    }, 2000);
    return true;
  } catch (error) {
    console.error("[story share]", error);
    set({ phase: "failed" });
    return false;
  } finally {
    clearInterval(creep);
  }
}

/** Try again with the same file and caption. */
export function retryShare(deps: ShareDeps): Promise<boolean> {
  const { file, ext, mediaType, previewUrl, caption, phase } = state;
  if (phase !== "failed" || !file || !previewUrl) return Promise.resolve(false);
  return shareStory({ file, ext, mediaType, previewUrl }, caption, deps);
}

/** Forget a failed share. */
export function discardShare() {
  if (state.phase === "sharing") return;
  if (state.previewUrl) revoke(state.previewUrl);
  state = IDLE;
  listeners.forEach((l) => l());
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
  state = IDLE;
  listeners.forEach((l) => l());
}

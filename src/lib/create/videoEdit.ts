// Trim and Sound (create-v3 5.7 and 5.11, VIDEO_TRIM): what this phone can do with a picked video,
// where a trim may start and end, and the copy-only cut itself. The rules are pure and tested in
// node (tests/create/videoEdit.test.ts). The work runs in videoEdit.worker.ts, the only module that
// imports mediabunny, so its code is a separate chunk fetched when a composer has a video: it opens
// the file, lists its keyframes and, after Post, copies the chosen range (and the sound, unless it
// is off) into the phone's private storage (OPFS), `create-edits/{jobId}.mp4`, as a fragmented MP4
// written in order in 16 MiB chunks, so memory stays flat however long the clip is.
import type { CollabContext, Draft, PickedVideo, PostKind, Trim } from "@/components/create/types";
import { REEL_MAX_SECONDS, collabAccepts } from "./inferType";

/** The shortest trim, in seconds (`trim.min`). */
export const TRIM_MIN_SECONDS = 1;
/** "−0.1 s" and "+0.1 s" on the end handle. */
export const END_STEP_SECONDS = 0.1;
/** The support check lists at most this many keyframes (spec 5.7). */
export const KEYFRAME_LIMIT = 2000;
/** The output is written in chunks of this size (StreamTarget `chunkSize`). */
export const EDIT_CHUNK_BYTES = 16 * 1024 * 1024;
/** Free space needed: 1.2 × the file + 50 MB (spec 5.7). */
export const SPACE_FACTOR = 1.2;
export const SPACE_EXTRA_BYTES = 50_000_000;
/** Sound off saves about this much a second on the data line (spec 5.7: 16 KB/s). */
export const MUTE_BYTES_PER_SECOND = 16_000;
/** The OPFS folder for trimmed copies. */
export const EDIT_DIR = "create-edits";
/** A copy no job claims is deleted once it is this old (AppShell's sweep, spec 5.11). */
export const STALE_EDIT_MS = 24 * 60 * 60 * 1000;
/** Two times this close are the same point (a keyframe the start already sits on). */
const SAME_TIME = 0.001;

/** Why Trim and Sound are left out on this phone, for the Info sheet (spec 8.1 `tools.fewer.*`). */
export type EditReason = "noStorage" | "lowSpace" | "unsupported";

/** What the support check learnt about a video this phone can trim. */
export type VideoFacts = {
  /** Seconds, as mediabunny measured the file. */
  duration: number;
  /** Keyframe times in seconds, ascending, at most KEYFRAME_LIMIT. */
  keyframes: number[];
  /** The file has an audio track that can be copied (Sound has something to turn off). */
  hasAudio: boolean;
};

export type VideoEditSupport =
  | { ok: true; facts: VideoFacts }
  /** `need`: bytes to free (lowSpace). */
  | { ok: false; reason: EditReason; need?: number };

/** The two upload failures of the copy path (spec 5.11). */
export type EditErrorCode = "edit_failed" | "edit_space";

// ---- what can be trimmed ----

/** MP4 and MOV can be cut here (WebM later). */
export function editableMime(mime: string): boolean {
  return mime === "video/mp4" || mime === "video/quicktime";
}

/** The free space a trim of a file this big needs. */
export function spaceNeeded(bytes: number): number {
  return Math.ceil(SPACE_FACTOR * Math.max(0, bytes) + SPACE_EXTRA_BYTES);
}

/** What the browser offers, as the support check reads it before opening the file. */
export type StorageFacts = {
  /** navigator.storage.getDirectory, FileSystemFileHandle.createWritable and Worker exist. */
  opfs: boolean;
  /** navigator.storage.estimate()'s answer, or null when there is none. */
  estimate: { quota: number; usage: number } | null;
};

/**
 * The checks that need no file reading (spec 5.7): the type, OPFS with createWritable, and free
 * space of 1.2 × the file + 50 MB. Null when they pass (mediabunny still has to open the file).
 */
export function storageCheck(
  mime: string,
  bytes: number,
  env: StorageFacts,
): Extract<VideoEditSupport, { ok: false }> | null {
  if (!editableMime(mime)) return { ok: false, reason: "unsupported" };
  if (!env.opfs || !env.estimate) return { ok: false, reason: "noStorage" };
  const free = Math.max(0, env.estimate.quota - env.estimate.usage);
  const need = spaceNeeded(bytes);
  if (free < need) return { ok: false, reason: "lowSpace", need: need - free };
  return null;
}

// ---- the range ----

/** The keyframe a cut starting at `t` really starts on: the first at or after it, else the last. */
export function snapStart(t: number, keyframes: readonly number[]): number {
  if (!keyframes.length) return Math.max(0, t);
  const at = keyframes.find((k) => k >= t - SAME_TIME);
  return at ?? keyframes[keyframes.length - 1];
}

/** "Earlier cut": the keyframe before `start`, or null at the first. */
export function prevKeyframe(start: number, keyframes: readonly number[]): number | null {
  for (let i = keyframes.length - 1; i >= 0; i--) {
    if (keyframes[i] < start - SAME_TIME) return keyframes[i];
  }
  return null;
}

/** "Later cut": the keyframe after `start`, or null at the last. */
export function nextKeyframe(start: number, keyframes: readonly number[]): number | null {
  return keyframes.find((k) => k > start + SAME_TIME) ?? null;
}

/** A booking that takes a Reel and not a Video (its trim is capped at 90 s). */
export function collabReelOnly(collab: CollabContext | null | undefined): boolean {
  return !!collab && collabAccepts(collab, "Reel") && !collabAccepts(collab, "Video");
}

/**
 * Whether the kind no longer follows the trimmed length (spec 5.7): chosen in the type menu or by
 * "Trim to 1:30", or a booking that takes only one of Reel and Video.
 */
export function kindFixed(draft: Pick<Draft, "kindLocked" | "collab">): boolean {
  if (draft.kindLocked) return true;
  const c = draft.collab;
  if (!c) return false;
  return collabAccepts(c, "Reel") !== collabAccepts(c, "Video");
}

/**
 * The longest the trim may be: 90.0 s as a Reel the creator chose (or "Trim to 1:30"), or in a
 * Reel-only booking; otherwise the whole clip (a longer trim makes it a Video).
 */
export function trimCap(
  draft: Pick<Draft, "kind" | "kindLocked" | "collab">,
  duration: number,
): number {
  const reel = collabReelOnly(draft.collab) || (draft.kind === "Reel" && kindFixed(draft));
  return reel ? Math.min(duration, REEL_MAX_SECONDS) : duration;
}

/** A tenth of a second, as the end handle moves and the readout shows. */
export function tenth(t: number): number {
  return Math.round(t * 10) / 10;
}

/**
 * The range kept inside the clip: start ≥ 0, end ≤ duration, at least 1 s long and at most `cap`.
 * The end moves to keep it legal; the start is never moved off the keyframe it was given unless
 * nothing else fits.
 */
export function clampTrim(trim: Trim, duration: number, cap: number = duration): Trim {
  const d = Math.max(0, duration);
  const max = Math.max(Math.min(cap, d), Math.min(TRIM_MIN_SECONDS, d));
  let start = Math.min(Math.max(0, trim.start), Math.max(0, d - Math.min(TRIM_MIN_SECONDS, d)));
  let end = Math.min(Math.max(trim.end, start + Math.min(TRIM_MIN_SECONDS, d)), d);
  if (end - start > max) end = start + max;
  if (end - start < Math.min(TRIM_MIN_SECONDS, d)) start = Math.max(0, end - TRIM_MIN_SECONDS);
  return { start, end };
}

/** A trim that keeps the whole clip is no trim (null). */
export function normalizeTrim(trim: Trim | null | undefined, duration: number): Trim | null {
  if (!trim) return null;
  if (trim.start <= SAME_TIME && trim.end >= duration - SAME_TIME) return null;
  return trim;
}

/** The picked video of a draft, or null. */
export function draftVideo(draft: Pick<Draft, "media">): PickedVideo | null {
  const first = draft.media[0];
  return first?.type === "video" ? first : null;
}

/** The range that posts: the trim, or the whole clip (null when its length is unknown). */
export function postedRange(draft: Pick<Draft, "media" | "trim">): Trim | null {
  const clip = draftVideo(draft);
  if (draft.trim) return draft.trim;
  if (!clip || clip.duration === null) return null;
  return { start: 0, end: clip.duration };
}

/** The length that posts, in seconds: the trimmed length, or the clip's (null when unknown). */
export function postedSeconds(draft: Pick<Draft, "media" | "trim">): number | null {
  const range = postedRange(draft);
  return range ? Math.max(0, range.end - range.start) : null;
}

/** Whether the post needs the copy path: a trim or Sound off (never the original then). */
export function videoEdited(draft: Pick<Draft, "media" | "trim" | "mute">): boolean {
  if (!draftVideo(draft)) return false;
  return !!draft.trim || !!draft.mute;
}

/**
 * The size that posts (spec 5.7's data line): the original's bytes in proportion to the kept
 * length, less 16 KB/s with Sound off. The whole file when nothing is cut or the length is unknown.
 */
export function editedBytes(draft: Pick<Draft, "media" | "trim" | "mute">): number {
  const clip = draftVideo(draft);
  if (!clip) return 0;
  const d = clip.duration;
  if (!d || d <= 0 || !videoEdited(draft)) return clip.bytes;
  const kept = postedSeconds(draft) ?? d;
  const bytes =
    clip.bytes * Math.min(1, kept / d) - (draft.mute ? MUTE_BYTES_PER_SECOND * kept : 0);
  return Math.max(1, Math.round(bytes));
}

/** A time on the trim readout: "0:10.5", "1:02:03.4". */
export function formatTrimTime(seconds: number): string {
  const t = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const tenths = Math.round(t * 10);
  const whole = Math.floor(tenths / 10);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = `${String(whole % 60).padStart(2, "0")}.${tenths % 10}`;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Whether a cover time is inside the range that posts. */
export function coverInRange(at: number | null, range: Trim | null): boolean {
  if (at === null || !range) return true;
  return at >= range.start - SAME_TIME && at <= range.end + SAME_TIME;
}

/** Where the default cover is sampled inside a range: 10 %, 30 % and 50 % of it (spec 5.7). */
export function rangeSampleTimes(range: Trim): number[] {
  const len = Math.max(0, range.end - range.start);
  const lo = range.start + Math.min(0.2, len / 4);
  const hi = Math.max(lo, range.end - 0.1);
  return [0.1, 0.3, 0.5].map((f) => Math.min(hi, Math.max(lo, range.start + len * f)));
}

/** The kind a trimmed length makes when the kind follows it: a Reel up to 90.0 s, else a Video. */
export function kindForLength(seconds: number): PostKind {
  return seconds <= REEL_MAX_SECONDS + SAME_TIME ? "Reel" : "Video";
}

// ---- files in OPFS ----

/** The copy's name in `create-edits/`: the upload job's id. */
export function editFileName(jobId: string): string {
  return `${jobId.replace(/[^\w.-]/g, "_")}.mp4`;
}

/**
 * The copies the sweep deletes (spec 5.11): older than 24 h and claimed by no job in the upload
 * store.
 */
export function staleEdits(
  entries: ReadonlyArray<{ name: string; lastModified: number }>,
  now: number,
  jobIds: readonly string[],
): string[] {
  const claimed = new Set(jobIds.map(editFileName));
  return entries
    .filter((e) => !claimed.has(e.name) && now - e.lastModified >= STALE_EDIT_MS)
    .map((e) => e.name);
}

/** The failure code for an error the copy path threw: a full disk is `edit_space`. */
export function editErrorCode(e: unknown): EditErrorCode {
  const name = e && typeof e === "object" ? (e as { name?: unknown }).name : null;
  const message = e && typeof e === "object" ? (e as { message?: unknown }).message : e;
  if (name === "QuotaExceededError") return "edit_space";
  if (
    typeof message === "string" &&
    /quota|no space|disk is full|not enough space/i.test(message)
  ) {
    return "edit_space";
  }
  return "edit_failed";
}

// ---- the worker ----

/** A request to the video edit worker. */
export type EditRequest =
  | { id: number; type: "probe"; file: Blob }
  | {
      id: number;
      type: "trim";
      file: Blob;
      name: string;
      start: number | null;
      end: number | null;
      mute: boolean;
    }
  | { id: number; type: "cancel" };

/** The worker's answers. */
export type EditReply =
  | { id: number; type: "progress"; fraction: number }
  | { id: number; type: "probed"; facts: VideoFacts }
  | { id: number; type: "trimmed"; bytes: number }
  | {
      id: number;
      type: "error";
      code: EditErrorCode | "unsupported" | "noStorage" | "canceled";
      message?: string;
    };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { onReply: (r: EditReply) => void }>();

function editWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./videoEdit.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<EditReply>) => pending.get(e.data.id)?.onReply(e.data);
  w.onerror = () => {
    // The worker died: every request still waiting fails, and the next one starts a new worker.
    for (const [id, p] of pending) p.onReply({ id, type: "error", code: "edit_failed" });
    pending.clear();
    worker = null;
  };
  worker = w;
  return w;
}

function storageFacts(): Promise<StorageFacts> {
  const nav = typeof navigator === "undefined" ? null : navigator;
  const opfs =
    !!nav?.storage?.getDirectory &&
    typeof Worker !== "undefined" &&
    typeof FileSystemFileHandle !== "undefined" &&
    "createWritable" in FileSystemFileHandle.prototype;
  if (!nav?.storage?.estimate) return Promise.resolve({ opfs, estimate: null });
  return nav.storage.estimate().then(
    (e) => ({
      opfs,
      estimate:
        typeof e.quota === "number" ? { quota: e.quota, usage: Math.max(0, e.usage ?? 0) } : null,
    }),
    () => ({ opfs, estimate: null }),
  );
}

/**
 * The support check's cheap half (type, OPFS, free space), with no file reading and no worker: run
 * at once, so a video this phone can't trim is known before the tools row settles. Null: the
 * worker still has to open the file (videoEditSupport).
 */
export function videoEditPrecheck(
  file: Blob,
  mime: string,
): Promise<Extract<VideoEditSupport, { ok: false }> | null> {
  return storageFacts().then(
    (env) => storageCheck(mime, file.size, env),
    () => null,
  );
}

const supportCache = new WeakMap<Blob, Promise<VideoEditSupport>>();

/**
 * Whether this phone can trim this video (spec 5.7 `videoEditSupport`): MP4 or MOV, OPFS with
 * createWritable, enough free space, and mediabunny opens it with a video track it can copy (and
 * sound it can copy, if it has any). Answers the keyframe times. Run in idle time; once per file.
 */
export function videoEditSupport(file: Blob, mime: string): Promise<VideoEditSupport> {
  const known = supportCache.get(file);
  if (known) return known;
  const run = (async (): Promise<VideoEditSupport> => {
    const early = storageCheck(mime, file.size, await storageFacts());
    if (early) return early;
    const reply = await ask({ type: "probe", file });
    if (reply.type === "probed") return { ok: true, facts: reply.facts };
    if (reply.type === "error" && reply.code === "noStorage") {
      return { ok: false, reason: "noStorage" };
    }
    return { ok: false, reason: "unsupported" };
  })().catch((): VideoEditSupport => ({ ok: false, reason: "unsupported" }));
  supportCache.set(file, run);
  return run;
}

function ask(
  req: { type: "probe"; file: Blob } | Omit<Extract<EditRequest, { type: "trim" }>, "id">,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<EditReply> {
  return new Promise((resolve) => {
    const id = ++seq;
    const w = editWorker();
    const stop = () => w.postMessage({ id, type: "cancel" } satisfies EditRequest);
    pending.set(id, {
      onReply(r) {
        if (r.type === "progress") {
          onProgress?.(r.fraction);
          return;
        }
        pending.delete(id);
        signal?.removeEventListener("abort", stop);
        resolve(r);
      },
    });
    if (signal?.aborted) {
      pending.delete(id);
      resolve({ id, type: "error", code: "canceled" });
      return;
    }
    signal?.addEventListener("abort", stop, { once: true });
    w.postMessage({ id, ...req } as EditRequest);
  });
}

/** Thrown by `trimToFile`: `code` is the job's failure; `need`, the bytes to free (edit_space). */
export class VideoEditError extends Error {
  readonly code: EditErrorCode;
  readonly need?: number;
  constructor(code: EditErrorCode, message?: string, need?: number) {
    super(message ?? code);
    this.name = "VideoEditError";
    this.code = code;
    this.need = need;
  }
}

async function editsDir(create: boolean): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return await root.getDirectoryHandle(EDIT_DIR, { create });
}

/**
 * The copy path (spec 5.11): the range (and the sound, unless muted) copied without re-encoding
 * into `create-edits/{jobId}.mp4`, then that file, read from OPFS (never held in memory). Fails
 * closed: if the video, or sound that should stay, can't be copied, nothing is made. A cancel (the
 * job stopped) or a failure leaves no file behind.
 */
export async function trimToFile(input: {
  jobId: string;
  file: Blob;
  trim: Trim | null;
  mute: boolean;
  signal: AbortSignal;
  onProgress?: (fraction: number) => void;
}): Promise<File> {
  const name = editFileName(input.jobId);
  const reply = await ask(
    {
      type: "trim",
      file: input.file,
      name,
      start: input.trim?.start ?? null,
      end: input.trim?.end ?? null,
      mute: input.mute,
    },
    input.onProgress,
    input.signal,
  );
  if (reply.type === "error" && reply.code === "canceled") {
    const e = new Error("Aborted");
    e.name = "AbortError";
    throw e;
  }
  if (reply.type !== "trimmed") {
    const code =
      reply.type === "error" && reply.code === "edit_space" ? "edit_space" : "edit_failed";
    const message = reply.type === "error" ? reply.message : undefined;
    if (code !== "edit_space") throw new VideoEditError(code, message);
    // How much to free: what the support check asks for, less what is free now.
    const facts = await storageFacts();
    const free = facts.estimate ? Math.max(0, facts.estimate.quota - facts.estimate.usage) : 0;
    throw new VideoEditError(code, message, Math.max(0, spaceNeeded(input.file.size) - free));
  }
  const dir = await editsDir(false);
  return await (await dir.getFileHandle(name)).getFile();
}

/** Deletes a job's copy, if there is one (the job went live, was stopped, discarded or let go). */
export async function removeEdit(jobId: string): Promise<void> {
  try {
    const dir = await editsDir(false);
    await dir.removeEntry(editFileName(jobId));
  } catch {
    // None, or OPFS isn't there: nothing to delete. A copy still being written goes with its job.
  }
}

/**
 * The sweep (spec 5.11), on every AppShell mount: copies older than 24 h that no job in the store
 * claims are deleted (an app closed mid-post, a renderer that was killed).
 */
export async function sweepEdits(jobIds: readonly string[], now = Date.now()): Promise<number> {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return 0;
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await editsDir(false);
  } catch {
    return 0;
  }
  const entries: { name: string; lastModified: number }[] = [];
  try {
    const it = (
      dir as unknown as {
        entries(): AsyncIterable<[string, FileSystemHandle]>;
      }
    ).entries();
    for await (const [name, handle] of it) {
      if (handle.kind !== "file") continue;
      try {
        const f = await (handle as FileSystemFileHandle).getFile();
        entries.push({ name, lastModified: f.lastModified });
      } catch {
        // Being written: not old.
      }
    }
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of staleEdits(entries, now, jobIds)) {
    try {
      await dir.removeEntry(name);
      removed++;
    } catch {
      // Still open somewhere: the next sweep tries again.
    }
  }
  return removed;
}

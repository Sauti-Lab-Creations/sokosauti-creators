// One post's upload as a pure state machine (spec 2.4 and 5.2). The manager (manager.ts) runs the
// work and feeds this reducer events; the posting row, pill and tray render the job it returns.
//
// queued → checking → preparing → uploading ⇄ {reconnecting, waiting_network, waiting_wifi}
//        → validating → creating → [delivering] → live
// any → paused (retries used up) | failed(code) | cancelled | live_unsent (brand step failed)
import type { CollabContext, Draft, Intent, PostKind } from "@/components/create/types";
import { videoEdited } from "@/lib/create/videoEdit";
import { RETRYABLE, type UploadErrorCode, type UploadErrorDetail } from "./errors";

export type JobStatus =
  | "queued"
  | "checking"
  | "preparing"
  | "uploading"
  | "reconnecting"
  | "waiting_network"
  | "waiting_wifi"
  | "paused"
  | "validating"
  | "creating"
  | "delivering"
  | "live"
  | "live_unsent"
  | "failed"
  | "cancelled";

/** Automatic retries after a request got no answer (or 408, 429, 5xx): 2 s, 8 s, 20 s, then paused. */
export const RETRY_DELAYS_MS = [2000, 8000, 20000] as const;
export const MAX_AUTO_RETRIES = RETRY_DELAYS_MS.length;

/**
 * Delivering to the brand is tried this many times in all (2 silent retries) before live_unsent,
 * while the booking check is what fails. A failed publish goes to live_unsent at once: the relay
 * may have saved it, so only Send again sends it again.
 */
export const DELIVER_TRIES = 3;

/** Where each stage sits on the bar, in percent (5.2). */
export const STAGE_PCT = {
  checking: [0, 2],
  preparing: [2, 5],
  uploading: [5, 92],
  validating: [92, 96],
  creating: [96, 99],
  delivering: [99, 100],
} as const;

/**
 * A trimmed or muted video (create-v3 5.11): the copy path is made on the phone while preparing,
 * which then weighs up to 15 % of the bar.
 */
export const EDIT_STAGE_PCT = {
  ...STAGE_PCT,
  preparing: [2, 15],
  uploading: [15, 92],
} as const;

/** The UI is updated at most 4 times a second for progress alone (2.4). */
export const PROGRESS_EVERY_MS = 250;

/** The time left is shown once the upload has run this long (S13). */
export const ETA_AFTER_MS = 5000;

/** Where a post's files went: the cover JPEG or first photo, the video, every photo in order. */
export type JobPaths = { cover?: string; media?: string; slides: string[] };

/** What each prepared file is for. Photos: the first is "cover", the rest "slide". */
export type FileRole = "cover" | "media" | "slide";

/**
 * The prepared files as the phone holds them (create-v3 1.4 item 13): object URLs of the baked
 * cover and slides with the cover's pixel size, so JustPosted's card has its final shape at first
 * paint. A video's cover is its full frame, sized as the clip.
 */
export type LocalMedia = { cover: string; slides: string[]; width: number; height: number };

/** A post being uploaded. Serialisable apart from `draft` and `local` (which hold the files). */
export type Job = {
  id: string;
  /**
   * The signed-in creator who tapped Post (their user id). Every step that reaches storage or the
   * server checks the session is still theirs (`other_account` if not), so a post left on a shared
   * phone never goes up, or is created, under the next creator who signs in.
   */
  ownerId: string;
  /** The draft's id: posts.id, the same on every retry (createPost is idempotent on it). */
  postId: string;
  kind: PostKind;
  intent: Intent;
  /** How many photos (0 for a video). */
  photos: number;
  /** The booking, for a delivery. Kept in the summary to reopen the picker after a kill. */
  collab: CollabContext | null;
  /** The relay content_type for a delivery, else null. */
  contentType: Draft["contentType"];
  topic: string | null;
  /** The draft with its files, or null for a job restored after the app was closed. */
  draft: Draft | null;
  /** A local object URL for the row and pill thumbnail, or null. */
  thumbUrl: string | null;
  /** The prepared files as object URLs, once prepared, while the job holds them; else null. */
  local: LocalMedia | null;
  status: JobStatus;
  /** The status to go back to after reconnecting, waiting or pausing. */
  resume: JobStatus | null;
  /** Bytes sent, as shown: like displayPct, it never goes backwards. */
  sentBytes: number;
  totalBytes: number;
  /** What the bar shows: never goes backwards. */
  displayPct: number;
  /** The transport can't report bytes (day-1 check D2 fallback): "Posting…" with no percentage. */
  indeterminate: boolean;
  /** The file being sent (0-based) and how many there are. */
  file: { index: number; count: number };
  /**
   * Photo i of n while preparing, else null. A trimmed or muted video is one item with the copy
   * path's progress (`fraction`, 0 to 1).
   */
  preparing: { index: number; count: number; fraction?: number } | null;
  /**
   * The video posts through the copy path (a trim or Sound off, create-v3 5.11): never the
   * original file. Absent in summaries from older builds.
   */
  videoEdit?: boolean;
  /** Storage path per prepared file, in upload order ("" until that file is up). */
  uploaded: string[];
  /** Paths a failed or abandoned attempt may have left behind, removed once the job ends. */
  orphans: string[];
  paths: JobPaths;
  /** Automatic retries used since the last success. */
  attempts: number;
  error: {
    code: UploadErrorCode;
    retryable: boolean;
    detail?: UploadErrorDetail;
    /** `edit_space`: the bytes to free on the phone. */
    need?: number;
  } | null;
  wifiOnly: boolean;
  /** Seconds left, once the estimate is stable (after 5 s of uploading), else null. */
  etaSeconds: number | null;
  /**
   * The title and caption the post was created with (Send again sends them to the brand), and
   * whether createPost wrote its booking (post_bookings): only then is it labelled booked at once.
   */
  post: { title: string; caption: string; booked?: boolean } | null;
  /**
   * createPost was sent at least once, so the post may be live even if no answer came back. Its
   * files are then never deleted without asking the server first (5.10).
   */
  createSent: boolean;
  createdAt: number;
  liveAt: number | null;
  /** postCount was 0 when Post was tapped: the first-post sheet follows. */
  wasFirstPost: boolean;
  /** For the automatic title ("Reel by Amina Wanjiru") and the placeholder cover's initials. */
  creatorName: string;
};

export type JobEvent =
  | { type: "START" }
  | { type: "CHECKED" }
  | { type: "PREPARING"; index: number; count: number }
  /** The copy path's progress (create-v3 5.11), 0 to 1. */
  | { type: "EDIT_PROGRESS"; fraction: number }
  | { type: "PREPARED"; totalBytes: number; count: number; local?: LocalMedia | null }
  | { type: "FILE"; index: number }
  /** Bytes sent of the whole post; null when the transport can't tell (D2 fallback). */
  | { type: "PROGRESS"; sentBytes: number | null; etaSeconds?: number | null }
  | { type: "FILE_DONE"; index: number; path: string; role: FileRole }
  /** An attempt that failed or was abandoned may have stored this path. */
  | { type: "ORPHAN"; path: string }
  /** A request got no answer (or 408, 429, 5xx). `offline`: the phone is offline too. */
  | { type: "NET_ERROR"; offline: boolean }
  /** Back to work after a backoff, a connection, Wi-Fi, or the page becoming visible. */
  | { type: "RESUME" }
  /** Wi-Fi only is on and the phone is on mobile data. */
  | { type: "WIFI_WAIT" }
  /** "Use data": post on mobile data after all. */
  | { type: "ALLOW_DATA" }
  | { type: "UPLOADED" }
  | { type: "VALIDATED" }
  | { type: "CREATED"; at: number; title: string; caption: string; booked?: boolean }
  | { type: "DELIVERED"; at: number }
  | { type: "DELIVER_FAILED"; at: number }
  | { type: "SEND_AGAIN" }
  | { type: "FAIL"; code: UploadErrorCode; detail?: UploadErrorDetail; need?: number }
  | { type: "RETRY" }
  | { type: "CANCEL" }
  | { type: "SET_WIFI_ONLY"; on: boolean }
  /** The server has the post after all (a lost answer, or the app closed while creating). */
  | { type: "FOUND"; at: number; title: string; caption: string }
  /** The server has no post with this id: its files can go. */
  | { type: "NOT_FOUND" };

const ENDED: readonly JobStatus[] = ["live", "live_unsent", "failed", "cancelled"];

/** Still working (or waiting to): everything but live, live_unsent, failed and cancelled. */
export function isActive(status: JobStatus): boolean {
  return !ENDED.includes(status);
}

/** The waits a job can be woken from (Retry, a connection, Wi-Fi, the page coming back). */
const WAITING: readonly JobStatus[] = ["reconnecting", "waiting_network", "waiting_wifi", "paused"];

export function isWaiting(status: JobStatus): boolean {
  return WAITING.includes(status);
}

/**
 * Stop posting is offered until the post is being created: after that it may already be live, and
 * deleting its files would break it. A job waiting to send createPost again (paused, reconnecting
 * or offline with `createSent`) can't be stopped either: Retry finishes it, as one post. A failed
 * job can always be discarded; the manager asks the server before it deletes anything.
 */
const CANCELLABLE: readonly JobStatus[] = [
  "queued",
  "checking",
  "preparing",
  "uploading",
  "reconnecting",
  "waiting_network",
  "waiting_wifi",
  "paused",
  "validating",
  "failed",
];

export function canCancel(job: Pick<Job, "status" | "createSent">): boolean {
  if (!CANCELLABLE.includes(job.status)) return false;
  return !(job.createSent && isActive(job.status));
}

/** The wake lock is held while one of these runs and the page is visible (5.1). */
export function holdsWakeLock(status: JobStatus): boolean {
  return ["checking", "preparing", "uploading", "validating", "creating", "delivering"].includes(
    status,
  );
}

/**
 * Using the network or the CPU now: what pauses feed reels and the video normaliser (2.5). A paused
 * job, or one waiting for a connection or Wi-Fi, uses neither. A queued job waits its turn: the
 * manager counts it only when nothing ahead of it is waiting (`hasWorkingJob`).
 */
export function isWorking(status: JobStatus): boolean {
  return holdsWakeLock(status);
}

/** A new job for a draft that was just posted. */
export function newJob(input: {
  id: string;
  ownerId: string;
  draft: Draft;
  thumbUrl: string | null;
  wasFirstPost: boolean;
  creatorName: string;
  now: number;
}): Job {
  const { draft } = input;
  return {
    id: input.id,
    ownerId: input.ownerId,
    postId: draft.id,
    kind: draft.kind,
    intent: draft.intent,
    photos: draft.media.filter((m) => m.type === "photo").length,
    collab: draft.collab,
    contentType: draft.contentType,
    topic: draft.topic,
    draft,
    thumbUrl: input.thumbUrl,
    local: null,
    status: "queued",
    resume: null,
    sentBytes: 0,
    totalBytes: draft.media.reduce((n, m) => n + m.bytes, 0),
    displayPct: 0,
    indeterminate: false,
    file: { index: 0, count: 0 },
    preparing: null,
    videoEdit: videoEdited(draft),
    uploaded: [],
    orphans: [],
    paths: { slides: [] },
    attempts: 0,
    error: null,
    wifiOnly: draft.waitForWifi,
    etaSeconds: null,
    post: null,
    createSent: false,
    createdAt: input.now,
    liveAt: null,
    wasFirstPost: input.wasFirstPost,
    creatorName: input.creatorName,
  };
}

/** The percentage this state is worth before the never-backwards rule (5.2). */
export function computePct(job: Job): number {
  const stages = job.videoEdit ? EDIT_STAGE_PCT : STAGE_PCT;
  const span = (stage: keyof typeof STAGE_PCT, f: number) => {
    const [a, b] = stages[stage];
    return a + (b - a) * Math.min(1, Math.max(0, f));
  };
  const status = isWaiting(job.status) ? (job.resume ?? "uploading") : job.status;
  switch (status) {
    case "checking":
      return span("checking", 0.5);
    case "preparing":
      if (job.preparing?.fraction !== undefined) return span("preparing", job.preparing.fraction);
      return span("preparing", job.preparing ? job.preparing.index / job.preparing.count : 0);
    case "uploading":
      return span("uploading", job.totalBytes ? job.sentBytes / job.totalBytes : 0);
    case "validating":
      return STAGE_PCT.validating[0];
    case "creating":
      return STAGE_PCT.creating[0];
    case "delivering":
      return STAGE_PCT.delivering[0];
    case "live":
    case "live_unsent":
      return 100;
    default:
      return 0;
  }
}

/** Applies `next` and keeps the shown percentage from going backwards. */
function settle(job: Job, next: Partial<Job>): Job {
  const out = { ...job, ...next };
  return { ...out, displayPct: Math.max(job.displayPct, computePct(out)) };
}

/** One transition. Events that don't apply to the current status leave the job as it is. */
export function reduceJob(job: Job, e: JobEvent): Job {
  const s = job.status;
  switch (e.type) {
    case "START":
      return s === "queued" ? settle(job, { status: "checking", error: null }) : job;
    case "CHECKED":
      return s === "checking" ? settle(job, { status: "preparing", attempts: 0 }) : job;
    case "PREPARING":
      return s === "preparing"
        ? settle(job, { preparing: { index: e.index, count: e.count } })
        : job;
    case "EDIT_PROGRESS":
      return s === "preparing"
        ? settle(job, {
            preparing: { index: 0, count: 1, fraction: Math.min(1, Math.max(0, e.fraction)) },
          })
        : job;
    case "PREPARED":
      if (s !== "preparing") return job;
      return settle(job, {
        status: "uploading",
        preparing: null,
        local: e.local ?? job.local,
        totalBytes: e.totalBytes,
        file: { index: 0, count: e.count },
        // A retried job keeps the files it already sent.
        uploaded: job.uploaded.length === e.count ? job.uploaded : Array(e.count).fill(""),
      });
    case "FILE":
      return s === "uploading" ? { ...job, file: { ...job.file, index: e.index } } : job;
    case "PROGRESS":
      if (s !== "uploading") return job;
      if (e.sentBytes === null) return { ...job, indeterminate: true };
      return settle(job, {
        // Shown like the bar: a file sent again after a reconnect never takes the MB back down.
        sentBytes: Math.max(job.sentBytes, Math.min(e.sentBytes, job.totalBytes || e.sentBytes)),
        etaSeconds: e.etaSeconds === undefined ? job.etaSeconds : e.etaSeconds,
      });
    case "FILE_DONE": {
      if (!isActive(s)) return job;
      const uploaded = [...job.uploaded];
      uploaded[e.index] = e.path;
      const paths: JobPaths = { ...job.paths, slides: [...job.paths.slides] };
      if (e.role === "media") paths.media = e.path;
      else if (job.kind === "Photo") {
        paths.slides[e.index] = e.path;
        if (e.index === 0) paths.cover = e.path;
      } else paths.cover = e.path;
      // A file that made it is no longer an orphan, and the next failure starts a fresh count.
      return {
        ...job,
        uploaded,
        paths,
        attempts: 0,
        orphans: job.orphans.filter((p) => p !== e.path),
      };
    }
    case "ORPHAN":
      return job.orphans.includes(e.path) ? job : { ...job, orphans: [...job.orphans, e.path] };
    case "NET_ERROR": {
      if (!isActive(s) || s === "queued" || isWaiting(s)) return job;
      if (e.offline) return settle(job, { status: "waiting_network", resume: s, etaSeconds: null });
      const attempts = job.attempts + 1;
      return settle(job, {
        status: attempts > MAX_AUTO_RETRIES ? "paused" : "reconnecting",
        resume: s,
        attempts,
        etaSeconds: null,
      });
    }
    case "RESUME":
      if (!isWaiting(s)) return job;
      return settle(job, {
        status: job.resume ?? "uploading",
        resume: null,
        attempts: s === "paused" ? 0 : job.attempts,
      });
    case "WIFI_WAIT":
      if (s !== "uploading") return job;
      return settle(job, { status: "waiting_wifi", resume: s, etaSeconds: null });
    case "ALLOW_DATA":
      if (s !== "waiting_wifi") return { ...job, wifiOnly: false };
      return settle(job, { status: job.resume ?? "uploading", resume: null, wifiOnly: false });
    case "SET_WIFI_ONLY":
      if (!e.on && s === "waiting_wifi") {
        return settle(job, { status: job.resume ?? "uploading", resume: null, wifiOnly: false });
      }
      return { ...job, wifiOnly: e.on };
    case "UPLOADED":
      return s === "uploading"
        ? settle(job, { status: "validating", sentBytes: job.totalBytes, etaSeconds: null })
        : job;
    case "VALIDATED":
      return s === "validating"
        ? settle(job, { status: "creating", attempts: 0, createSent: true })
        : job;
    case "CREATED": {
      if (s !== "creating") return job;
      const post = { title: e.title, caption: e.caption, booked: e.booked === true };
      return job.collab
        ? settle(job, { status: "delivering", attempts: 0, post })
        : settle(job, { status: "live", liveAt: e.at, post });
    }
    case "DELIVERED":
      return s === "delivering"
        ? settle(job, { status: "live", liveAt: job.liveAt ?? e.at, error: null })
        : job;
    case "DELIVER_FAILED":
      if (s !== "delivering") return job;
      return settle(job, {
        status: "live_unsent",
        liveAt: job.liveAt ?? e.at,
        error: { code: "relay", retryable: false },
      });
    case "SEND_AGAIN":
      return s === "live_unsent" ? settle(job, { status: "delivering", error: null }) : job;
    case "FAIL":
      if (!isActive(s)) return job;
      return settle(job, {
        status: "failed",
        resume: null,
        etaSeconds: null,
        error: {
          code: e.code,
          retryable: RETRYABLE[e.code],
          ...(e.detail ? { detail: e.detail } : {}),
          ...(e.need !== undefined ? { need: e.need } : {}),
        },
      });
    case "RETRY":
      if (s === "failed" && job.error?.retryable) {
        // A booking post that was created is live: only its brand step is left to do.
        if (job.post && job.collab) {
          return settle(job, { status: "delivering", error: null, attempts: 0 });
        }
        return settle(job, { status: "queued", error: null, attempts: 0 });
      }
      if (s === "reconnecting" || s === "waiting_network" || s === "paused") {
        return settle(job, { status: job.resume ?? "uploading", resume: null, attempts: 0 });
      }
      return job;
    case "CANCEL":
      return canCancel(job) ? { ...job, status: "cancelled", resume: null, etaSeconds: null } : job;
    case "FOUND": {
      if (!job.createSent || (s !== "failed" && s !== "cancelled")) return job;
      const post = { title: e.title, caption: e.caption };
      const live = { resume: null, etaSeconds: null, liveAt: job.liveAt ?? e.at, post };
      // A booking's post still has to reach the brand: Send again, as after a kill (restoreJob).
      return job.collab
        ? settle(job, {
            ...live,
            status: "live_unsent",
            error: { code: "relay", retryable: false },
          })
        : settle(job, { ...live, status: "live", error: null });
    }
    case "NOT_FOUND":
      return job.createSent && s === "failed" ? { ...job, createSent: false } : job;
  }
}

/** Seconds left at the current rate, or null for the first 5 s of uploading (S13). */
export function estimateEta(input: {
  startedAt: number;
  startBytes: number;
  now: number;
  sentBytes: number;
  totalBytes: number;
}): number | null {
  const elapsed = input.now - input.startedAt;
  const sent = input.sentBytes - input.startBytes;
  if (elapsed < ETA_AFTER_MS || sent <= 0) return null;
  const rate = sent / elapsed;
  return Math.max(0, Math.round((input.totalBytes - input.sentBytes) / rate / 1000));
}

/**
 * Whether a change is shown now: a new status, error, file or path at once, progress alone at most
 * every 250 ms (4 updates a second).
 */
export function shouldNotify(before: Job | undefined, after: Job, lastAt: number, now: number) {
  if (!before) return true;
  if (
    before.status !== after.status ||
    before.error !== after.error ||
    before.file.index !== after.file.index ||
    // A new photo (or the start and end of preparing) shows at once; the copy path's fraction is
    // progress like bytes.
    before.preparing?.index !== after.preparing?.index ||
    before.preparing?.count !== after.preparing?.count ||
    (before.preparing === null) !== (after.preparing === null) ||
    before.uploaded !== after.uploaded ||
    before.wifiOnly !== after.wifiOnly ||
    before.indeterminate !== after.indeterminate
  ) {
    return true;
  }
  return now - lastAt >= PROGRESS_EVERY_MS;
}

/** What sessionStorage keeps of a job (2.4): enough to explain it after the app was closed. */
export type JobSummary = Omit<Job, "draft" | "thumbUrl" | "local">;

export function summarize(job: Job): JobSummary {
  const { draft: _draft, thumbUrl: _thumb, local: _local, ...rest } = job;
  return rest;
}

/** Failures whose tray actions don't need the files, so they survive the app being closed. */
const KEPT_FAILURES: readonly UploadErrorCode[] = [
  "too_large",
  "bad_file",
  "suspended",
  "unfunded",
  "killed",
];

/**
 * A job brought back after Android closed the app (5.10). Its files are gone from memory, so a job
 * that was still working becomes failed with `killed` (choose the media again; the caption is kept
 * in the saved draft), as does a failure only Retry or Edit could fix. A job closed while creating
 * keeps `createSent`: its post may be live, and the manager asks the server (FOUND or NOT_FOUND)
 * before anything is deleted. A live post whose brand step failed keeps its paths for Send again;
 * a post that was being delivered is live, so it is offered Send again too. Finished jobs are
 * dropped, and so is a summary that names no creator: whose post it is can't be told.
 */
export function restoreJob(summary: JobSummary): Job | null {
  if (typeof summary.ownerId !== "string" || !summary.ownerId) return null;
  const job: Job = {
    ...summary,
    // A summary from an older build has no createSent: one left creating may have sent it.
    createSent: summary.createSent === true || summary.status === "creating",
    draft: null,
    thumbUrl: null,
    local: null,
  };
  if (job.status === "live" || job.status === "cancelled") return null;
  if (job.status === "live_unsent" || job.status === "delivering") {
    return job.post
      ? { ...job, status: "live_unsent", resume: null, error: { code: "relay", retryable: false } }
      : null;
  }
  if (job.status === "failed" && job.error && KEPT_FAILURES.includes(job.error.code)) return job;
  return {
    ...job,
    status: "failed",
    resume: null,
    etaSeconds: null,
    error: { code: "killed", retryable: false },
  };
}

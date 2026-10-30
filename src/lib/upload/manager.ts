// The root upload manager (spec 5.1 to 5.10): a module-level store of upload jobs, not tied to any
// screen, so a post keeps going while the creator moves around the app. One job runs at a time;
// later ones wait. Each job runs through the pure reducer in uploadMachine.ts; the work itself
// (the booking check, photo compression, the transport, validation, createPost and the delivery)
// comes in through `UploadDeps`, so tests drive it with fakes (tests/upload/uploadMachine.test.ts).
// The app's instance uses the browser's (browserDeps.ts).
import { useSyncExternalStore } from "react";
import type { CropRect, Draft } from "@/components/create/types";
import { track } from "@/lib/analytics/track";
import { aspectRatio } from "@/lib/create/compressImage";
import { clearCreateSession, clearSavedDraft, writeJustPosted } from "@/lib/create/persist";
import { newPostInput, saveLastTopic, type NewPostInput } from "@/lib/create/postFields";
import { extForMime } from "@/lib/media/sniff";
import { browserUploadDeps } from "./browserDeps";
import {
  DeliveryUnsure,
  deliverToBrand,
  type DeliverableCheck,
  type DeliverablePayload,
} from "./deliver";
import { UploadError, blockCode, classifyError, isAbort } from "./errors";
import { concurrencyFor, mustWaitForWifi, type NetEnv } from "./netPolicy";
import type { Transport } from "./transportXhr";
import {
  DELIVER_TRIES,
  MAX_AUTO_RETRIES,
  PROGRESS_EVERY_MS,
  RETRY_DELAYS_MS,
  canCancel,
  estimateEta,
  holdsWakeLock,
  isActive,
  isWorking,
  newJob,
  reduceJob,
  restoreJob,
  shouldNotify,
  summarize,
  type FileRole,
  type Job,
  type JobEvent,
  type JobSummary,
} from "./uploadMachine";

/** sessionStorage: a summary of every job, written on each transition (2.4). */
export const JOBS_KEY = "sokosauti.create.jobs.v1";

/** A live job's local URLs are revoked after this long if nothing released them sooner. */
export const LIVE_URLS_MS = 5 * 60 * 1000;

/** Sign-out waits this long at most for a stopped post's files to be deleted. */
export const SIGN_OUT_WAIT_MS = 3000;

/** The screen wake lock, where the browser has one. */
export type WakeLockEnv = {
  request(): Promise<{ release(): Promise<void> } | null>;
  visible(): boolean;
  onVisibilityChange(cb: () => void): () => void;
};

/** Everything the manager does to the outside world. */
export type UploadDeps = {
  /** The signed-in creator's id, for storage paths; null when signed out. */
  userId(): Promise<string | null>;
  transport: Transport;
  checkDeliverable(bookingId: string): Promise<DeliverableCheck>;
  validate(path: string): Promise<unknown>;
  createPost(input: NewPostInput): Promise<{ id: string; duplicate?: boolean }>;
  /**
   * The post with this id as the server has it (its title and caption), or null when there is
   * none. Asked before deleting the files of a post whose createPost was sent (5.10).
   */
  findPost(postId: string): Promise<{ title: string; caption: string } | null>;
  publishDeliverable(payload: DeliverablePayload): Promise<unknown>;
  publicUrl(path: string): string;
  /** Best-effort delete of stored paths (Stop posting, Discard, leftovers). */
  remove(paths: string[]): Promise<void>;
  compressPhoto(file: Blob, crop: CropRect | null, ratio: number): Promise<{ blob: Blob }>;
  placeholderCover(name: string): Promise<Blob>;
  net: NetEnv;
  clock: {
    now(): number;
    /** Resolves after `ms`, or rejects with an AbortError when `signal` aborts. */
    sleep(ms: number, signal: AbortSignal): Promise<void>;
    /** Runs `fn` after `ms`; returns the cancel. */
    later(fn: () => void, ms: number): () => void;
  };
  /** Where the job summary goes (sessionStorage), or null. */
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  wakeLock: WakeLockEnv | null;
  urls: { create(blob: Blob): string; revoke(url: string): void };
  /** Five random characters for storage paths. */
  random(): string;
  /**
   * Subscribes to sign-in with the creator's id: their own posts that failed with `auth` resume,
   * and another creator's are let go. Returns the unsubscribe.
   */
  onSignedIn?(cb: (userId: string) => void): () => void;
  /** Subscribes to sign-out (here, in another tab, or the session ended); returns the unsubscribe. */
  onSignedOut?(cb: () => void): () => void;
};

/** What the UI hears about besides the job list. */
export type UploadEvent =
  | { type: "live"; job: Job }
  | { type: "unsent"; job: Job }
  | { type: "paused"; job: Job }
  | { type: "failed"; job: Job };

/** A draft handed over by the composer's Post, with the signed-in creator who posted it. */
export type EnqueueInput = {
  draft: Draft;
  wasFirstPost: boolean;
  creatorName: string;
  ownerId: string;
};

export type UploadManager = {
  /** Starts posting a draft; returns the job id. */
  enqueue(input: EnqueueInput): string;
  /** Retry now: a paused, waiting or retryable failed job. */
  retry(id: string): void;
  /**
   * Stop posting, or Discard a failed job: deletes its uploaded files. When createPost was sent,
   * the server is asked first, and a post that exists comes back as live with its files. Returns
   * false when the job can't be stopped (it is being created or delivered: it may be live).
   */
  cancel(id: string): boolean;
  /** Send again: a live post the brand step didn't reach. */
  sendAgain(id: string): void;
  /** Wi-Fi only on or off for a job (S5-j, the tray's switch). */
  setWifiOnly(id: string, on: boolean): void;
  /** "Use data": post a job waiting for Wi-Fi on mobile data now. */
  allowMobileData(id: string): void;
  /** Takes an ended job off the list and frees its local URLs. */
  dismiss(id: string): void;
  /** Frees a live job's local URLs once the server post replaced them (JustPosted). */
  releaseUrls(id: string): void;
  /**
   * Takes a failed job back for "Edit post" or "Choose another file": removes it and its uploaded
   * files (asking the server first when createPost was sent), and returns its draft (null for a
   * job restored after the app was closed).
   */
  takeDraft(id: string): Draft | null;
  /**
   * Brings back the job summary after Android closed the app (call once on AppShell mount, once the
   * session is known): only `ownerId`'s posts; another creator's summaries are dropped.
   */
  restore(ownerId: string | null): void;
  /**
   * Sign-out, called before the session is cleared: the creator's posts that aren't live yet are
   * stopped and their files deleted while the session can still do it (a post whose createPost was
   * sent may be live, so it is let go with its files), and the saved summary, caption, pending pick
   * and JustPosted are cleared. Resolves once the deletes answered, or after SIGN_OUT_WAIT_MS.
   */
  endSession(): Promise<void>;
  /** The jobs as last published to the UI, oldest first (progress at most 4 times a second). */
  getJobs(): Job[];
  /** One job as it is now, unthrottled. */
  getJob(id: string): Job | undefined;
  subscribe(listener: () => void): () => void;
  onEvent(listener: (e: UploadEvent) => void): () => void;
  /** Any job still working or waiting. */
  hasActiveJob(): boolean;
  /** Any job using the network or the CPU now (isWorking): not paused or waiting. */
  hasWorkingJob(): boolean;
  /** Resolves when no job is running (tests). */
  idle(): Promise<void>;
};

/** One prepared file: what is sent and how it is named. */
type PreparedFile = { role: FileRole; blob: Blob; mime: string; ext: string };

/** A storage path: `${uid}/${Date.now()}-${rand5}-${cover|media|slide}.${ext}` (never `-norm.mp4`). */
export function storagePath(uid: string, role: FileRole, ext: string, now: number, rand: string) {
  return `${uid}/${now}-${rand}-${role}.${ext}`;
}

function abortError(): Error {
  const e = new Error("Aborted");
  e.name = "AbortError";
  return e;
}

export function createUploadManager(deps: UploadDeps): UploadManager {
  const jobs = new Map<string, Job>();
  const prepared = new Map<string, PreparedFile[]>();
  /** Object URLs each job owns (its media previews and thumbnail), revoked when it is let go. */
  const owned = new Map<string, string[]>();
  const urlTimers = new Map<string, () => void>();
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(e: UploadEvent) => void>();
  let published: Job[] = [];
  let lastNotify = -Infinity;
  let cancelNotify: (() => void) | null = null;
  let running = false;
  let idleWaiters: Array<() => void> = [];
  let current: { id: string; ctl: AbortController } | null = null;
  let seq = 0;
  let lock: { release(): Promise<void> } | null = null;
  let lockPending = false;
  /** Jobs whose post went live (the live side effects run once, even after Send again). */
  const wentLive = new Set<string>();
  /** Jobs restored unsure whether their post went live, waiting to ask the server again. */
  const asking = new Map<string, AbortController>();

  deps.wakeLock?.onVisibilityChange(() => syncWakeLock());
  deps.onSignedIn?.((userId) => {
    for (const job of [...jobs.values()]) {
      // Another creator's post is never shown or run in this session: it is let go (its files
      // can't be deleted as someone else).
      if (job.ownerId !== userId) letGo(job.id);
      else if (job.status === "failed" && job.error?.code === "auth") retry(job.id);
    }
  });
  deps.onSignedOut?.(() => {
    // The session is gone: a post still working stops where it is and waits for its creator to
    // sign in again (`auth`); it never carries on under whoever signs in next.
    for (const job of [...jobs.values()]) {
      if (!isActive(job.status)) continue;
      wake(job.id);
      update(job.id, { type: "FAIL", code: "auth" });
    }
  });

  // ---- store ----

  function flush() {
    cancelNotify?.();
    cancelNotify = null;
    lastNotify = deps.clock.now();
    published = [...jobs.values()];
    listeners.forEach((l) => l());
  }

  function notify(before: Job | undefined, after: Job | undefined) {
    const now = deps.clock.now();
    if (!after || shouldNotify(before, after, lastNotify, now)) {
      flush();
      return;
    }
    if (!cancelNotify) {
      cancelNotify = deps.clock.later(flush, Math.max(0, PROGRESS_EVERY_MS - (now - lastNotify)));
    }
  }

  function persist() {
    if (!deps.storage) return;
    try {
      const list: JobSummary[] = [...jobs.values()].map(summarize);
      deps.storage.setItem(JOBS_KEY, JSON.stringify(list));
    } catch {
      // Storage blocked or full: a closed app then forgets the job.
    }
  }

  function emit(e: UploadEvent) {
    eventListeners.forEach((l) => {
      try {
        l(e);
      } catch {
        // A listener's failure never stops the upload.
      }
    });
  }

  function update(id: string, event: JobEvent): Job | undefined {
    const before = jobs.get(id);
    if (!before) return undefined;
    const after = reduceJob(before, event);
    if (after === before) return before;
    jobs.set(id, after);
    if (
      before.status !== after.status ||
      before.error !== after.error ||
      before.uploaded !== after.uploaded ||
      before.orphans !== after.orphans ||
      before.post !== after.post ||
      before.wifiOnly !== after.wifiOnly
    ) {
      persist();
    }
    if (before.status !== after.status) onStatus(after);
    notify(before, after);
    return after;
  }

  function onStatus(job: Job) {
    syncWakeLock();
    const network = deps.net.connectionType() ?? "unknown";
    if (job.status === "live" || job.status === "live_unsent") {
      wentLiveOnce(job, network);
      emit({ type: job.status === "live" ? "live" : "unsent", job });
    } else if (job.status === "failed" && job.error) {
      track("job_failed", { code: job.error.code, network });
      emit({ type: "failed", job });
    } else if (job.status === "paused") {
      emit({ type: "paused", job });
    }
  }

  /**
   * The post is live (5.11): JustPosted is set, the saved caption cleared, the topic remembered,
   * the prepared bytes and leftover attempts let go, and the local URLs freed once JustPosted has
   * the server's copy (or after 5 minutes).
   */
  function wentLiveOnce(job: Job, network: string) {
    if (wentLive.has(job.id)) return;
    wentLive.add(job.id);
    writeJustPosted({ id: job.postId, at: deps.clock.now(), kind: job.kind, topic: job.topic });
    clearSavedDraft();
    saveLastTopic(job.topic);
    track("post_live", {
      kind: job.kind,
      ms_since_tap: Math.max(0, deps.clock.now() - job.createdAt),
      network,
    });
    prepared.delete(job.id);
    if (job.orphans.length) void deps.remove(job.orphans).catch(() => {});
    urlTimers.get(job.id)?.();
    urlTimers.set(
      job.id,
      deps.clock.later(() => releaseUrls(job.id), LIVE_URLS_MS),
    );
  }

  function releaseUrls(id: string) {
    urlTimers.get(id)?.();
    urlTimers.delete(id);
    const urls = owned.get(id) ?? [];
    owned.delete(id);
    urls.forEach((u) => {
      try {
        deps.urls.revoke(u);
      } catch {
        // Already revoked.
      }
    });
  }

  /** Deletes what a job stored, best effort (Stop posting, Discard, taking it back to edit). */
  function removeStored(job: Job): Promise<void> {
    const paths = [...job.uploaded.filter(Boolean), ...job.orphans];
    return paths.length ? deps.remove(paths).catch(() => {}) : Promise.resolve();
  }

  /**
   * Cleans up after a job that was let go. A job whose createPost was sent may be live with these
   * very files, so the server is asked first (5.10): no post, the files go; a post, they stay,
   * and with `bringBack` the job comes back as live (live but not sent, for a booking) so the
   * creator sees it; no answer, they stay.
   */
  function cleanUp(job: Job, bringBack: boolean): Promise<void> {
    if (!job.createSent) return removeStored(job);
    return deps.findPost(job.postId).then(
      (found) => {
        if (!found) return removeStored(job);
        if (!bringBack || jobs.has(job.id)) return;
        // Its local media was let go with the job.
        const base: Job = { ...job, draft: null, thumbUrl: null };
        const back = reduceJob(base, { type: "FOUND", at: deps.clock.now(), ...found });
        if (back === base) return;
        jobs.set(job.id, back);
        persist();
        onStatus(back);
        flush();
      },
      () => {
        // No answer: the files stay, so a live post never loses them.
      },
    );
  }

  /**
   * A job brought back with createSent: the server says whether its post went live. With no
   * answer (offline, or the request failed) it asks again when the phone is back online or the
   * page becomes visible; meanwhile the tray says it is checking and offers only Discard.
   */
  function resolveSent(id: string) {
    const job = jobs.get(id);
    if (!job || job.status !== "failed" || !job.createSent) return;
    void deps.findPost(job.postId).then(
      (found) => {
        update(
          id,
          found ? { type: "FOUND", at: deps.clock.now(), ...found } : { type: "NOT_FOUND" },
        );
      },
      () => askAgainOnWake(id),
    );
  }

  function askAgainOnWake(id: string) {
    if (asking.has(id) || !jobs.has(id)) return;
    const ctl = new AbortController();
    asking.set(id, ctl);
    deps.net.waitForWake(ctl.signal).then(
      () => {
        if (asking.get(id) !== ctl) return;
        asking.delete(id);
        resolveSent(id);
      },
      () => {
        // Stopped: the job was let go.
      },
    );
  }

  function stopAsking(id: string) {
    asking.get(id)?.abort();
    asking.delete(id);
  }

  /** Takes a job off the list without touching the server (its files stay). */
  function letGo(id: string) {
    if (!jobs.has(id)) return;
    wake(id);
    stopAsking(id);
    prepared.delete(id);
    releaseUrls(id);
    jobs.delete(id);
    persist();
    flush();
    drive();
  }

  // ---- wake lock ----

  function syncWakeLock() {
    const wl = deps.wakeLock;
    if (!wl) return;
    const want = wl.visible() && [...jobs.values()].some((j) => holdsWakeLock(j.status));
    if (want && !lock && !lockPending) {
      lockPending = true;
      wl.request()
        .then((sentinel) => {
          lock = sentinel;
          lockPending = false;
          // A job may have ended while the lock was being taken.
          if (lock && ![...jobs.values()].some((j) => holdsWakeLock(j.status))) {
            const l = lock;
            lock = null;
            void l.release().catch(() => {});
          }
        })
        .catch(() => {
          lockPending = false;
        });
    } else if (!want && lock) {
      const l = lock;
      lock = null;
      void l.release().catch(() => {});
    }
  }

  // ---- the runner ----

  function wake(id: string) {
    if (current?.id === id) current.ctl.abort();
  }

  function drive() {
    if (running) return;
    running = true;
    void (async () => {
      try {
        for (;;) {
          const next = [...jobs.values()].find((j) => isActive(j.status));
          if (!next) break;
          await runJob(next.id);
        }
      } finally {
        running = false;
        const waiters = idleWaiters;
        idleWaiters = [];
        waiters.forEach((w) => w());
      }
    })();
  }

  async function runJob(id: string) {
    for (;;) {
      const job = jobs.get(id);
      if (!job || !isActive(job.status)) return;
      const ctl = new AbortController();
      current = { id, ctl };
      try {
        await stepOnce(job, ctl.signal);
        // Every step moves the job on unless it was woken; anything else would spin.
        const after = jobs.get(id);
        if (after && after.status === job.status && !ctl.signal.aborted) {
          update(id, { type: "FAIL", code: "unknown" });
        }
      } catch (e) {
        if (!ctl.signal.aborted) handleError(id, e);
      } finally {
        if (current?.ctl === ctl) current = null;
      }
    }
  }

  function handleError(id: string, e: unknown) {
    if (isAbort(e)) return;
    const code = classifyError(e, deps.net.online());
    if (code === "network") update(id, { type: "NET_ERROR", offline: false });
    else if (code === "offline") update(id, { type: "NET_ERROR", offline: true });
    else update(id, { type: "FAIL", code });
  }

  async function stepOnce(job: Job, signal: AbortSignal) {
    const id = job.id;
    switch (job.status) {
      case "queued":
        update(id, { type: "START" });
        return;
      case "checking":
        return check(job, signal);
      case "preparing":
        return prepare(job, signal);
      case "uploading":
        return upload(job, signal);
      case "validating":
        return validate(job, signal);
      case "creating":
        return create(job, signal);
      case "delivering":
        return deliver(job, signal);
      case "reconnecting": {
        const delay = RETRY_DELAYS_MS[Math.min(job.attempts, MAX_AUTO_RETRIES) - 1] ?? 0;
        await deps.clock.sleep(delay, signal);
        update(id, { type: "RESUME" });
        return;
      }
      case "waiting_network":
        await deps.net.waitForNetwork(signal);
        update(id, { type: "RESUME" });
        return;
      case "waiting_wifi":
        if (mustWaitForWifi(job.wifiOnly, deps.net.connectionType())) {
          await deps.net.waitForWifi(signal);
        }
        update(id, { type: "RESUME" });
        return;
      case "paused":
        await deps.net.waitForWake(signal);
        update(id, { type: "RESUME" });
        return;
      default:
        return;
    }
  }

  /**
   * The session must still be the creator's who posted: `auth` with none, `other_account` when
   * someone else signed in. Asked before every step that reaches storage or the server.
   */
  async function signedInOwner(job: Job): Promise<string> {
    const uid = await deps.userId();
    if (!uid) throw new UploadError("auth", "No session");
    if (uid !== job.ownerId) throw new UploadError("other_account", "Another account is signed in");
    return uid;
  }

  async function check(job: Job, signal: AbortSignal) {
    await signedInOwner(job);
    if (signal.aborted) return;
    if (job.collab) {
      // Nothing is uploaded and nothing goes public for a booking that can't take it (R10).
      const res = await deps.checkDeliverable(job.collab.bookingId);
      if (signal.aborted) return;
      if (!res.ok) {
        update(job.id, { type: "FAIL", code: blockCode(res.reason) });
        return;
      }
    }
    update(job.id, { type: "CHECKED" });
  }

  async function prepare(job: Job, signal: AbortSignal) {
    const draft = job.draft;
    if (!draft) {
      update(job.id, { type: "FAIL", code: "killed" });
      return;
    }
    let files = prepared.get(job.id);
    if (!files) {
      const out: PreparedFile[] = [];
      const first = draft.media[0];
      if (first?.type === "video") {
        // The cover is the one the composer captured, or the branded placeholder: never the .mp4.
        const cover = draft.coverBlob ?? (await deps.placeholderCover(job.creatorName));
        out.push({ role: "cover", blob: cover, mime: "image/jpeg", ext: "jpg" });
        out.push({
          role: "media",
          blob: first.file,
          mime: first.mime,
          ext: extForMime(first.mime) ?? "mp4",
        });
      } else {
        const photos = draft.media.filter((m) => m.type === "photo");
        for (let i = 0; i < photos.length; i++) {
          if (signal.aborted) throw abortError();
          update(job.id, { type: "PREPARING", index: i, count: photos.length });
          const p = photos[i];
          const role: FileRole = i === 0 ? "cover" : "slide";
          if (p.gif) {
            out.push({ role, blob: p.file, mime: "image/gif", ext: "gif" });
            continue;
          }
          let blob: Blob;
          try {
            const ratio = aspectRatio(draft.aspect, p.width, p.height);
            ({ blob } = await deps.compressPhoto(p.file, draft.crops[p.key] ?? null, ratio));
          } catch {
            throw new UploadError("bad_file", "Couldn't prepare the photo");
          }
          out.push({ role, blob, mime: "image/jpeg", ext: "jpg" });
        }
      }
      if (!out.length) throw new UploadError("bad_file", "Nothing to post");
      files = out;
      prepared.set(job.id, files);
    }
    if (signal.aborted) return;
    const totalBytes = files.reduce((n, f) => n + f.blob.size, 0);
    update(job.id, { type: "PREPARED", totalBytes, count: files.length });
  }

  async function upload(job: Job, signal: AbortSignal) {
    const id = job.id;
    const files = prepared.get(id);
    if (!files) {
      update(id, { type: "FAIL", code: "killed" });
      return;
    }
    const type = deps.net.connectionType();
    if (mustWaitForWifi(job.wifiOnly, type)) {
      update(id, { type: "WIFI_WAIT" });
      return;
    }
    const uid = await signedInOwner(job);
    // Stopped while the session was read: no file goes.
    if (signal.aborted) throw abortError();
    const pool = new AbortController();
    const stop = () => pool.abort();
    signal.addEventListener("abort", stop);
    // Moving onto mobile data with Wi-Fi only on stops the file being sent.
    const unsubscribe = deps.net.onConnectionChange(() => {
      const now = jobs.get(id);
      if (now && mustWaitForWifi(now.wifiOnly, deps.net.connectionType())) {
        update(id, { type: "WIFI_WAIT" });
        wake(id);
      }
    });
    const todo = files.map((_, i) => i).filter((i) => !job.uploaded[i]);
    let doneBytes = files.reduce((n, f, i) => n + (job.uploaded[i] ? f.blob.size : 0), 0);
    const startedAt = deps.clock.now();
    const startBytes = doneBytes;
    const inflight = new Map<number, number>();
    const progress = () => {
      const sent = doneBytes + [...inflight.values()].reduce((n, b) => n + b, 0);
      const now = jobs.get(id);
      const totalBytes = now?.totalBytes ?? sent;
      const etaSeconds = estimateEta({
        startedAt,
        startBytes,
        now: deps.clock.now(),
        sentBytes: sent,
        totalBytes,
      });
      update(id, { type: "PROGRESS", sentBytes: sent, etaSeconds });
    };
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        if (pool.signal.aborted) throw abortError();
        const i = todo[next++];
        const f = files[i];
        const path = storagePath(uid, f.role, f.ext, deps.clock.now(), deps.random());
        inflight.set(i, 0);
        update(id, { type: "FILE", index: Math.min(...inflight.keys()) });
        try {
          await deps.transport.put({
            path,
            blob: f.blob,
            contentType: f.mime,
            signal: pool.signal,
            onProgress: (loaded) => {
              if (loaded === null) {
                update(id, { type: "PROGRESS", sentBytes: null });
                return;
              }
              inflight.set(i, loaded);
              progress();
            },
          });
        } catch (e) {
          // The file may have been stored before the answer was lost: remember it for clean-up.
          inflight.delete(i);
          update(id, { type: "ORPHAN", path });
          throw e;
        }
        inflight.delete(i);
        doneBytes += f.blob.size;
        update(id, { type: "FILE_DONE", index: i, path, role: f.role });
        progress();
      }
    };
    try {
      // A video's cover goes first, then the video; a carousel sends two photos at a time on Wi-Fi.
      const limit = job.kind === "Photo" ? concurrencyFor(type) : 1;
      const workers = Array.from({ length: Math.min(limit, todo.length) }, () =>
        worker().catch((e: unknown) => {
          pool.abort();
          throw e;
        }),
      );
      const results = await Promise.allSettled(workers);
      const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failed) {
        // Report the real failure, not a sibling's abort.
        const real = results.find(
          (r): r is PromiseRejectedResult => r.status === "rejected" && !isAbort(r.reason),
        );
        throw (real ?? failed).reason;
      }
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", stop);
    }
    if (signal.aborted) return;
    update(id, { type: "UPLOADED" });
  }

  async function validate(job: Job, signal: AbortSignal) {
    await signedInOwner(job);
    for (const path of job.uploaded) {
      if (signal.aborted) return;
      if (path) await deps.validate(path);
    }
    if (signal.aborted) return;
    update(job.id, { type: "VALIDATED" });
  }

  async function create(job: Job, signal: AbortSignal) {
    const draft = job.draft;
    if (!draft) {
      update(job.id, { type: "FAIL", code: "killed" });
      return;
    }
    const cover = job.paths.cover;
    if (!cover) throw new UploadError("unknown", "No cover path");
    await signedInOwner(job);
    if (signal.aborted) return;
    const input = newPostInput(
      draft,
      { cover, media: job.paths.media ?? null, slides: job.paths.slides },
      job.creatorName,
    );
    // Same id on every try: a lost answer followed by a retry is still one post.
    await deps.createPost(input);
    if (signal.aborted) return;
    update(job.id, {
      type: "CREATED",
      at: deps.clock.now(),
      title: input.title,
      caption: input.caption,
    });
  }

  async function deliver(job: Job, signal: AbortSignal) {
    if (!job.collab || !job.post) {
      update(job.id, { type: "DELIVER_FAILED", at: deps.clock.now() });
      return;
    }
    await signedInOwner(job);
    if (signal.aborted) return;
    const delivery = {
      collab: job.collab,
      postId: job.postId,
      contentType: job.contentType,
      kind: job.kind,
      paths: job.paths,
      title: job.post.title,
      caption: job.post.caption,
    };
    for (let attempt = 1; ; attempt++) {
      try {
        await deliverToBrand(delivery, deps);
        if (signal.aborted) return;
        update(job.id, { type: "DELIVERED", at: deps.clock.now() });
        return;
      } catch (e) {
        if (signal.aborted) return;
        // Only the booking check is tried again by itself: a publish may have reached the brand.
        if (e instanceof DeliveryUnsure || attempt >= DELIVER_TRIES) {
          update(job.id, { type: "DELIVER_FAILED", at: deps.clock.now() });
          return;
        }
        await deps.clock.sleep(RETRY_DELAYS_MS[attempt - 1], signal);
      }
    }
  }

  // ---- actions ----

  function enqueue(input: EnqueueInput): string {
    const id = `job-${deps.clock.now().toString(36)}-${(seq++).toString(36)}`;
    const { draft } = input;
    const urls = draft.media.flatMap((m) =>
      m.type === "video" ? [m.url] : m.previewUrl ? [m.previewUrl] : [],
    );
    const first = draft.media[0];
    let thumbUrl: string | null = null;
    if (first?.type === "photo") thumbUrl = first.previewUrl;
    else if (draft.coverBlob) {
      thumbUrl = deps.urls.create(draft.coverBlob);
      urls.push(thumbUrl);
    }
    owned.set(id, urls);
    const job = newJob({
      id,
      ownerId: input.ownerId,
      draft,
      thumbUrl,
      wasFirstPost: input.wasFirstPost,
      creatorName: input.creatorName,
      now: deps.clock.now(),
    });
    jobs.set(id, job);
    persist();
    notify(undefined, job);
    drive();
    return id;
  }

  function retry(id: string) {
    const before = jobs.get(id);
    const after = update(id, { type: "RETRY" });
    if (before && after && after.status !== before.status) {
      wake(id);
      drive();
    }
  }

  function cancel(id: string): boolean {
    const job = jobs.get(id);
    if (!job || !canCancel(job)) return false;
    // Another creator's post: nothing of theirs is looked up or deleted as this session.
    if (job.error?.code === "other_account") {
      letGo(id);
      return true;
    }
    update(id, { type: "CANCEL" });
    wake(id);
    stopAsking(id);
    prepared.delete(id);
    releaseUrls(id);
    jobs.delete(id);
    persist();
    flush();
    drive();
    void cleanUp(job, true);
    return true;
  }

  function sendAgain(id: string) {
    const before = jobs.get(id);
    const after = update(id, { type: "SEND_AGAIN" });
    if (before && after && after.status !== before.status) drive();
  }

  function setWifiOnly(id: string, on: boolean) {
    const before = jobs.get(id);
    let after = update(id, { type: "SET_WIFI_ONLY", on });
    if (after && on && after.status === "uploading") {
      if (mustWaitForWifi(true, deps.net.connectionType())) {
        after = update(id, { type: "WIFI_WAIT" });
      }
    }
    if (before && after && after.status !== before.status) wake(id);
  }

  function allowMobileData(id: string) {
    const before = jobs.get(id);
    const after = update(id, { type: "ALLOW_DATA" });
    if (before && after && after.status !== before.status) wake(id);
  }

  function dismiss(id: string) {
    const job = jobs.get(id);
    if (!job || isActive(job.status)) return;
    stopAsking(id);
    prepared.delete(id);
    releaseUrls(id);
    jobs.delete(id);
    persist();
    flush();
  }

  function takeDraft(id: string): Draft | null {
    const job = jobs.get(id);
    if (!job || job.status !== "failed") return null;
    void cleanUp(job, false);
    stopAsking(id);
    prepared.delete(id);
    // The draft's media URLs go back to the composer; only a thumbnail made here is let go.
    const keep = new Set(
      job.draft?.media.flatMap((m) =>
        m.type === "video" ? [m.url] : m.previewUrl ? [m.previewUrl] : [],
      ) ?? [],
    );
    owned.set(
      id,
      (owned.get(id) ?? []).filter((u) => !keep.has(u)),
    );
    releaseUrls(id);
    jobs.delete(id);
    persist();
    flush();
    return job.draft;
  }

  function restore(ownerId: string | null) {
    // Signed out: nothing is shown, and the summary waits for its creator.
    if (!deps.storage || !ownerId) return;
    let list: JobSummary[] = [];
    try {
      const raw = deps.storage.getItem(JOBS_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) list = parsed as JobSummary[];
    } catch {
      return;
    }
    let changed = false;
    const unsure: string[] = [];
    for (const summary of list) {
      if (!summary || typeof summary.id !== "string" || jobs.has(summary.id)) continue;
      // Another creator's post stays theirs: not shown here, and dropped from the phone.
      if (summary.ownerId !== ownerId) continue;
      const job = restoreJob(summary);
      if (!job) continue;
      // A restored live post already ran its live steps before the app was closed.
      if (job.status === "live_unsent") wentLive.add(job.id);
      jobs.set(job.id, job);
      if (job.status === "failed" && job.createSent) unsure.push(job.id);
      changed = true;
    }
    persist();
    if (changed) flush();
    unsure.forEach(resolveSent);
  }

  async function endSession(): Promise<void> {
    const deletes: Promise<void>[] = [];
    for (const job of [...jobs.values()]) {
      // What Stop posting or Discard could end goes the same way: stopped, and its files deleted
      // (for a failed post whose createPost was sent, only if the server has no such post). A post
      // being created or delivered, or live, may be public: it is let go with its files. Another
      // creator's post is let go untouched.
      const clean = canCancel(job) && job.error?.code !== "other_account";
      letGo(job.id);
      if (clean) deletes.push(cleanUp(job, false));
    }
    persist();
    clearCreateSession();
    if (!deletes.length) return;
    await Promise.race([
      Promise.allSettled(deletes),
      new Promise<void>((resolve) => deps.clock.later(resolve, SIGN_OUT_WAIT_MS)),
    ]);
  }

  return {
    enqueue,
    retry,
    cancel,
    sendAgain,
    setWifiOnly,
    allowMobileData,
    dismiss,
    releaseUrls,
    takeDraft,
    restore,
    endSession,
    getJobs: () => published,
    getJob: (id) => jobs.get(id),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    hasActiveJob: () => [...jobs.values()].some((j) => isActive(j.status)),
    hasWorkingJob: () => [...jobs.values()].some((j) => isWorking(j.status)),
    idle() {
      if (!running) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
}

// ---- the app's instance ----

let instance: UploadManager | null = null;

/** The app's manager, built on first use in the browser (null during server rendering). */
export function uploads(): UploadManager | null {
  if (instance) return instance;
  if (typeof window === "undefined") return null;
  instance = createUploadManager(browserUploadDeps());
  return instance;
}

const EMPTY: Job[] = [];

function subscribeApp(listener: () => void): () => void {
  return uploads()?.subscribe(listener) ?? (() => {});
}

/** Every job, oldest first, for the posting row, pill, tray and Live card. */
export function useUploads(): Job[] {
  return useSyncExternalStore(
    subscribeApp,
    () => uploads()?.getJobs() ?? EMPTY,
    () => EMPTY,
  );
}

/** Whether any job is still working or waiting (the pill, the normaliser's busy gate). */
export function useHasActiveUpload(): boolean {
  return useSyncExternalStore(
    subscribeApp,
    () => uploads()?.hasActiveJob() ?? false,
    () => false,
  );
}

/** The app manager's actions, safe to call before it exists (they then do nothing). */
export const uploadActions = {
  enqueue: (input: EnqueueInput) => uploads()?.enqueue(input) ?? null,
  retry: (id: string) => uploads()?.retry(id),
  cancel: (id: string) => uploads()?.cancel(id) ?? false,
  sendAgain: (id: string) => uploads()?.sendAgain(id),
  setWifiOnly: (id: string, on: boolean) => uploads()?.setWifiOnly(id, on),
  allowMobileData: (id: string) => uploads()?.allowMobileData(id),
  dismiss: (id: string) => uploads()?.dismiss(id),
  releaseUrls: (id: string) => uploads()?.releaseUrls(id),
  takeDraft: (id: string) => uploads()?.takeDraft(id) ?? null,
  restore: (ownerId: string | null) => uploads()?.restore(ownerId),
  /** Before signing out (Settings): see UploadManager.endSession. */
  endSession: () => uploads()?.endSession() ?? Promise.resolve(),
  onEvent: (listener: (e: UploadEvent) => void) => uploads()?.onEvent(listener) ?? (() => {}),
  hasActiveJob: () => uploads()?.hasActiveJob() ?? false,
  hasWorkingJob: () => uploads()?.hasWorkingJob() ?? false,
  getJobs: () => uploads()?.getJobs() ?? EMPTY,
};

/** Whether a booking has a delivery under way (the Collabs row shows "Delivering…", 5.11). */
export function deliveringFor(jobs: Job[], bookingId: string): boolean {
  return jobs.some((j) => j.collab?.bookingId === bookingId && isActive(j.status));
}

/**
 * The queries to invalidate when a post goes live (5.11): the feeds, the creator's own posts and
 * profile (the Account grid and post count), and for a delivery the bookings.
 */
export function liveQueryKeys(job: Job, userId: string | null): unknown[][] {
  const keys: unknown[][] = [
    ["posts"],
    ["my-posts", userId],
    ["my-profile", userId],
    ["my-profile-mini"],
  ];
  if (job.collab) keys.push(["collab", "bookings"]);
  return keys;
}

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  nextUnnormalizedVideo,
  replaceMyPostMedia,
  markMyPostNormalized,
  nextCommunityVideoToNormalize,
  submitCommunityNormalizedMedia,
  markCommunityVideoUnprocessable,
} from "@/lib/posts.functions";
import { abortTranscode, isTranscodeAbort, transcodeToMp4 } from "@/lib/transcode-video";
import {
  normalizerCurrentPostId,
  normalizerPaused,
  normalizerStatus,
  pauseNormalizer,
  setNormalizerCurrent,
  setNormalizerStatus,
  subscribeNormalizerStatus,
  type NormalizerStatus,
} from "@/lib/normalizerCurrent";
import {
  headSize,
  normProgress,
  readBody,
  type NormProgress,
  type NormStage,
} from "@/lib/normalizeProgress";
import { useSession } from "@/hooks/use-session";
import { isUploadBusy, subscribeUploadBusy } from "@/components/create/createStore";
import { COMMUNITY_GATE, NORMALIZER_QUIET } from "@/components/create/flags";
import { useLowTier } from "@/components/create/shellUi";
import { t } from "@/components/upload/copy";
import { FOCUS } from "@/components/collab/ui";
import {
  OWN_NORMALIZE_MAX_BYTES,
  communityGateOpen,
  ownGateOpen,
  ownNormalizeAllowed,
  readDeviceSignals,
} from "@/lib/android/deviceTier";
import { readLastLive } from "@/lib/create/persist";
import { MAX_VIDEO_BYTES } from "@/lib/media/limits";
import { isUserFacingError } from "@/lib/userFacingError";
import { cn } from "@/lib/utils";

/**
 * Background worker that walks a creator's older un-normalized video uploads
 * and re-encodes them in the browser to constant 30fps MP4 — the same
 * pipeline the upload flow uses for new posts. This fixes playback lag on
 * variable-frame-rate edits (CapCut / InShot / Premiere sped-up segments)
 * without asking creators to re-upload anything.
 *
 * Runs at low priority when the tab is visible, from AppShell on every page.
 * Processes one video at a time, three failures per post mark it "normalized"
 * to skip it forever.
 *
 * It waits while the create flow is open or a post is uploading, and an
 * encode in progress when that starts is stopped without counting as a
 * failure (a community claim then expires on its own). Other creators'
 * videos are only taken on Wi-Fi, with Save-Data off and 4 GB of memory or
 * more (COMMUNITY_GATE, owner decision O3).
 *
 * With NORMALIZER_QUIET (create-v3 section 4) it shows nothing of its own:
 * /account draws the own-mode row (NormalizerRow) and /collaborations the
 * community card, from the status in normalizerCurrent.ts. The creator's own
 * videos pass `ownNormalizeAllowed` first (that gate, 200 MB or less by a HEAD
 * request, 10 minutes after this phone's last post went live); a video that
 * doesn't is skipped quietly for the session and waits for a Premium community
 * helper. Pause keeps the normaliser off for the session.
 */

const MAX_ATTEMPTS = 3;
const IDLE_POLL_MS = 25_000;
const BUCKET = "creator-media";
const COMMUNITY_MAX_PER_SESSION = 6;

/**
 * One run at a time for the whole app. AppShell mounts a worker per page, and a run started on one
 * page goes on after a navigation (its row follows), so the next page's worker must not start a
 * second one beside it.
 */
const run = {
  running: false,
  /** Stops the current run's download when the app gets busy (spec 5.9). */
  abort: null as AbortController | null,
  attempts: new Map<string, number>(),
  communityDone: 0,
  /** Own posts skipped quietly this session: over 200 MB, or a size the server didn't give. */
  ownSkipped: new Set<string>(),
};

function stopped(): Error {
  const e = new Error("The normaliser was stopped.");
  e.name = "AbortError";
  return e;
}

function show(mode: NormalizerStatus["mode"], stage: NormStage, fraction: number | null) {
  setNormalizerStatus({ mode, progress: normProgress(stage, fraction) });
}

type OwnPost = { id: string; media_url: string; trailer_url: string | null; cover_url: string };
/**
 * Another creator's video claimed for the community. The result goes to the claim's own staging path
 * in the private normalize-staging bucket (security week 1, CR-S3); the server copies it into the
 * owner's folder. The helper never writes where a post plays from.
 */
type CommunityPost = {
  id: string;
  source_url: string;
  claim_token: string;
  staging_bucket: string;
  staging_path: string;
};
/** Where an encode is uploaded. */
type UploadTarget = { bucket: string; path: string };

export function VideoNormalizerWorker({ ui = "none" }: { ui?: "none" | "pill" | "card" }) {
  const { user } = useSession();
  const nextFn = useServerFn(nextUnnormalizedVideo);
  const replaceFn = useServerFn(replaceMyPostMedia);
  const skipFn = useServerFn(markMyPostNormalized);
  const nextCommunityFn = useServerFn(nextCommunityVideoToNormalize);
  const submitCommunityFn = useServerFn(submitCommunityNormalizedMedia);
  const skipCommunityFn = useServerFn(markCommunityVideoUnprocessable);
  const cancelledRef = useRef(false);

  // The create flow opened or a post started uploading: stop the encode and the download.
  useEffect(() => {
    if (!user) return;
    return subscribeUploadBusy(() => {
      if (!isUploadBusy() || !run.running) return;
      run.abort?.abort();
      abortTranscode();
    });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    cancelledRef.current = false;
    const paused = () => NORMALIZER_QUIET && normalizerPaused();

    const tick = async () => {
      if (run.running || cancelledRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (isUploadBusy() || paused()) return;
      run.running = true;
      const ctl = new AbortController();
      run.abort = ctl;
      try {
        // Prefer own un-normalized videos first; fall back to helping
        // normalize other creators' laggy uploads (capped per session).
        const signals = readDeviceSignals();
        if (!NORMALIZER_QUIET || ownGateOpen(signals, readLastLive(), Date.now())) {
          const own = await nextFn();
          if (own.post && !run.ownSkipped.has(own.post.id)) {
            if (await processOwn(own.post, ctl.signal)) return;
          }
        }
        if (ctl.signal.aborted || paused()) return;
        if (run.communityDone >= COMMUNITY_MAX_PER_SESSION) return;
        if (COMMUNITY_GATE && !communityGateOpen(signals)) return;
        // `staging: true`: this worker uploads to the claim's staging path (an older build gets nothing).
        const comm = await nextCommunityFn({ data: { staging: true } });
        if (!comm.post || ctl.signal.aborted || paused()) return;
        await processCommunity(comm.post, ctl.signal);
      } catch {
        /* transient; try again next tick */
      } finally {
        run.running = false;
        if (run.abort === ctl) run.abort = null;
        setNormalizerStatus(null);
      }
    };

    /**
     * Downloads, re-encodes and uploads one video, reporting each stage (create-v3 4 item 4).
     * Over `cap` (from the Content-Length before downloading, or the bytes as they arrive) nothing
     * is encoded and the answer is the size.
     */
    const runTranscode = async (
      mode: NormalizerStatus["mode"],
      fetchUrl: string,
      filename: string,
      cap: number,
      signal: AbortSignal,
      target: UploadTarget,
    ): Promise<{ path: string } | { tooBig: number }> => {
      show(mode, "download", null);
      const resp = await fetch(fetchUrl, { signal });
      if (!resp.ok) throw new Error(`fetch ${resp.status}`);
      const read = await readBody(resp, cap, (f) => show(mode, "download", f));
      if ("tooBig" in read) return read;
      const inputFile = new File([read.blob], filename, {
        type: read.blob.type || "video/mp4",
      });
      const out = await transcodeToMp4(inputFile, undefined, (s) =>
        show(mode, s.stage, s.stage === "encode" ? s.fraction : null),
      );
      if (signal.aborted) throw stopped();
      show(mode, "upload", null);
      const up = await supabase.storage.from(target.bucket).upload(target.path, out, {
        contentType: "video/mp4",
        upsert: false,
      });
      if (up.error) throw up.error;
      // Stopped while uploading (Pause, or the post was deleted): the copy is not used. (A staged
      // community file can't be removed from the browser; the server clears it with its claim.)
      if (signal.aborted) {
        void supabase.storage
          .from(target.bucket)
          .remove([target.path])
          .catch(() => {});
        throw stopped();
      }
      return { path: target.path };
    };

    /** Works on one of the creator's own videos. False: skipped quietly (try other creators'). */
    const processOwn = async (post: OwnPost, signal: AbortSignal): Promise<boolean> => {
      const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(post.media_url);
      if (NORMALIZER_QUIET) {
        const bytes = await headSize(pub.publicUrl, signal);
        if (bytes !== null && bytes > MAX_VIDEO_BYTES) {
          // Too big for any phone, as before the gate: skipped for good.
          await skipFn({ data: { post_id: post.id } });
          return true;
        }
        const signals = readDeviceSignals();
        const at = { lastLiveAt: readLastLive(), now: Date.now() };
        if (!ownNormalizeAllowed(signals, bytes, at)) {
          // The size is why (the rest was checked before asking): not again this session.
          if (ownGateOpen(signals, at.lastLiveAt, at.now)) run.ownSkipped.add(post.id);
          return false;
        }
      }
      const attempt = (run.attempts.get(post.id) ?? 0) + 1;
      run.attempts.set(post.id, attempt);
      // A delete of this post (create-v3 3.5) or Pause stops the encode and the download first.
      setNormalizerCurrent({
        postId: post.id,
        abort: () => {
          run.abort?.abort();
          abortTranscode();
        },
      });
      try {
        const cap = NORMALIZER_QUIET ? OWN_NORMALIZE_MAX_BYTES : MAX_VIDEO_BYTES;
        const result = await runTranscode(
          "own",
          pub.publicUrl,
          post.media_url.split("/").pop() ?? "in.mp4",
          cap,
          signal,
          { bucket: BUCKET, path: `${user!.id}/${Date.now()}-norm.mp4` },
        );
        if ("tooBig" in result) {
          run.attempts.set(post.id, attempt - 1);
          if (result.tooBig > MAX_VIDEO_BYTES || !NORMALIZER_QUIET) {
            await skipFn({ data: { post_id: post.id } });
          } else {
            run.ownSkipped.add(post.id);
          }
          return true;
        }
        await replaceFn({
          data: { post_id: post.id, media_url: result.path, trailer_url: result.path },
        });
        run.attempts.delete(post.id);
      } catch (err) {
        if (isTranscodeAbort(err)) {
          // Stopped because the app got busy: this attempt doesn't count.
          run.attempts.set(post.id, attempt - 1);
          return true;
        }
        console.error("normalize (own) failed", err);
        if (attempt >= MAX_ATTEMPTS) {
          try { await skipFn({ data: { post_id: post.id } }); } catch { /* noop */ }
        }
      } finally {
        if (normalizerCurrentPostId() === post.id) setNormalizerCurrent(null);
        setNormalizerStatus(null);
      }
      return true;
    };

    const processCommunity = async (post: CommunityPost, signal: AbortSignal) => {
      const attempt = (run.attempts.get(post.id) ?? 0) + 1;
      run.attempts.set(post.id, attempt);
      try {
        const result = await runTranscode(
          "community",
          post.source_url,
          "source.mp4",
          MAX_VIDEO_BYTES,
          signal,
          { bucket: post.staging_bucket, path: post.staging_path },
        );
        if ("tooBig" in result) {
          await skipCommunityFn({ data: { post_id: post.id, claim_token: post.claim_token } });
          run.communityDone += 1;
          return;
        }
        // The server reads the claim's staging path itself; no path is sent.
        await submitCommunityFn({ data: { post_id: post.id, claim_token: post.claim_token } });
        run.communityDone += 1;
        run.attempts.delete(post.id);
      } catch (err) {
        if (isTranscodeAbort(err)) {
          // Stopped because the app got busy: the claim expires on its own (10 minutes).
          run.attempts.set(post.id, attempt - 1);
          return;
        }
        console.error("normalize (community) failed", err);
        if (isUserFacingError(err) && err.code === "refused") {
          // The server refused the result and holds the post (review R1): the encode counts as this
          // session's work, and the post isn't tried again this session.
          run.attempts.set(post.id, MAX_ATTEMPTS);
          run.communityDone += 1;
          return;
        }
        if (attempt >= MAX_ATTEMPTS) {
          try {
            await skipCommunityFn({ data: { post_id: post.id, claim_token: post.claim_token } });
          } catch { /* noop */ }
          run.communityDone += 1;
        }
      } finally {
        setNormalizerStatus(null);
      }
    };

    // Kick off immediately, then poll while idle.
    tick();
    const iv = window.setInterval(tick, IDLE_POLL_MS);
    const onVis = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelledRef.current = true;
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [user, nextFn, replaceFn, skipFn, nextCommunityFn, submitCommunityFn, skipCommunityFn]);

  const status = useNormalizerStatus();
  if (!user || !status || ui === "none") return null;
  if (!NORMALIZER_QUIET) return <LegacyProgress status={status} compact={ui === "pill"} />;
  if (ui === "card" && status.mode === "community") {
    return <CommunityCard progress={status.progress} />;
  }
  return null;
}

/** The attempt under way, kept live from the worker. */
function useNormalizerStatus(): NormalizerStatus | null {
  return useSyncExternalStore(subscribeNormalizerStatus, normalizerStatus, normalizerStatus);
}

/**
 * /account's row in own mode (create-v3 4 item 3): 56 px under the profile header (taller when
 * larger text wraps it), the spinner, the honest percent and Pause. Screen readers hear the percent
 * in steps of 10.
 */
export function NormalizerRow({ className }: { className?: string }) {
  const status = useNormalizerStatus();
  const lowTier = useLowTier();
  if (!NORMALIZER_QUIET || status?.mode !== "own") return null;
  const { progress } = status;
  return (
    <div
      className={cn(
        "relative flex min-h-14 items-center gap-3 overflow-hidden rounded-xl bg-surface py-1.5 pl-4 pr-1 ring-1 ring-inset ring-hairline",
        className,
      )}
    >
      <Loader2
        className="h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        aria-hidden
      />
      <p
        role="status"
        className="min-w-0 flex-1 text-[13px] leading-[18px] tabular-nums text-foreground/90"
      >
        <span aria-hidden>{ownLine(progress.pct)}</span>
        <span className="sr-only">{ownLine(tens(progress.pct))}</span>
      </p>
      <button
        type="button"
        onClick={pauseNormalizer}
        className={cn(
          "inline-flex min-h-12 shrink-0 items-center rounded-full px-3 text-[13px] font-semibold text-primary active:bg-white/8",
          FOCUS,
        )}
      >
        {t("norm.pause")}
      </button>
      <NormBar progress={progress} still={lowTier} />
    </div>
  );
}

/** /collaborations' card in community mode (create-v3 4 item 3), where the old inline card was. */
function CommunityCard({ progress }: { progress: NormProgress }) {
  const lowTier = useLowTier();
  return (
    <div className="relative mt-6 flex items-start gap-3 overflow-hidden rounded-2xl bg-surface p-4 text-[13px] leading-[18px] text-foreground/90 ring-1 ring-inset ring-primary/30">
      <Loader2
        className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        aria-hidden
      />
      <div role="status" className="min-w-0 flex-1">
        <p className="font-semibold">{t("norm.community.title")}</p>
        <p className="text-muted-foreground">
          <span aria-hidden>{communityLine(progress.pct)}</span>
          <span className="sr-only">{communityLine(tens(progress.pct))}</span>
        </p>
      </div>
      <NormBar progress={progress} still={lowTier} />
    </div>
  );
}

/** The row's line with its percent, or without one while nothing is measured (never "0 %"). */
function ownLine(pct: number | null): string {
  return pct === null ? t("norm.own.noPct") : t("norm.own", { n: pct });
}

function communityLine(pct: number | null): string {
  return pct === null ? t("norm.community.body.noPct") : t("norm.community.body", { n: pct });
}

/** The percent in steps of 10 for screen readers, so the live region isn't read at every step. */
function tens(pct: number | null): number | null {
  return pct === null || pct < 10 ? null : Math.floor(pct / 10) * 10;
}

/**
 * The 2 px bar along the bottom: the share done, or a third of the track sliding across while the
 * stage has no measure (held still, full width at 40 %, on the low tier and with reduced motion).
 */
function NormBar({ progress, still }: { progress: NormProgress; still: boolean }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-white/10"
    >
      {progress.indeterminate ? (
        <span
          className={cn(
            "absolute inset-y-0 left-0 bg-primary",
            still
              ? "w-full opacity-40"
              : "w-1/3 animate-[norm-slide_1.4s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-40",
          )}
        />
      ) : (
        <span
          className="block h-full w-full origin-left bg-primary transition-transform duration-300 ease-linear motion-reduce:transition-none"
          style={{ transform: `scaleX(${(progress.pct ?? 0) / 100})` }}
        />
      )}
    </span>
  );
}

/** NORMALIZER_QUIET off: the floating pill and the inline card as they were (rollback). */
function LegacyProgress({ status, compact }: { status: NormalizerStatus; compact: boolean }) {
  const progress = status.progress.pct;
  const label =
    status.mode === "community" ? "Smoothing a video for the community" : "Smoothing older video";
  const detail =
    status.mode === "community"
      ? "We're helping re-encode a laggy video to constant 30fps for everyone. Keep this tab open —"
      : "We're re-encoding one of your uploads to constant 30fps so it plays without lag. Keep this tab open —";

  if (compact) {
    return (
      <div className="fixed bottom-20 left-1/2 z-40 w-[min(92vw,440px)] -translate-x-1/2 rounded-full border border-primary/30 bg-popover/95 px-3 py-2 text-xs text-foreground shadow-lg backdrop-blur-xl">
        <div className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-primary" />
          <span className="truncate font-semibold">{label}{progress !== null ? ` · ${progress}%` : ""}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-6 flex items-start gap-3 rounded-2xl bg-surface p-4 text-[13px] leading-[18px] text-foreground/90 ring-1 ring-inset ring-primary/30">
      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{label}…</p>
        <p className="text-muted-foreground">
          {detail}
          {progress !== null ? ` ${progress}%` : " starting"}
        </p>
      </div>
    </div>
  );
}

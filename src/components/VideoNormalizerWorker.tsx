import { useEffect, useRef, useState } from "react";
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
import { normalizerCurrentPostId, setNormalizerCurrent } from "@/lib/normalizerCurrent";
import { useSession } from "@/hooks/use-session";
import { isUploadBusy, subscribeUploadBusy } from "@/components/create/createStore";
import { COMMUNITY_GATE } from "@/components/create/flags";
import { communityGateOpen, readDeviceSignals } from "@/lib/android/deviceTier";
import { MAX_VIDEO_BYTES } from "@/lib/media/limits";

/**
 * Background worker that walks a creator's older un-normalized video uploads
 * and re-encodes them in the browser to constant 30fps MP4 — the same
 * pipeline the upload flow uses for new posts. This fixes playback lag on
 * variable-frame-rate edits (CapCut / InShot / Premiere sped-up segments)
 * without asking creators to re-upload anything.
 *
 * Runs at low priority when the tab is visible and the creator is on their
 * own account page. Processes one video at a time, three failures per post
 * mark it "normalized" to skip it forever.
 *
 * It waits while the create flow is open or a post is uploading, and an
 * encode in progress when that starts is stopped without counting as a
 * failure (a community claim then expires on its own). Other creators'
 * videos are only taken on Wi-Fi, with Save-Data off and 4 GB of memory or
 * more (COMMUNITY_GATE, owner decision O3).
 */

const MAX_ATTEMPTS = 3;
const IDLE_POLL_MS = 25_000;
const BUCKET = "creator-media";

export function VideoNormalizerWorker({ compact = false }: { compact?: boolean }) {
  const { user } = useSession();
  const nextFn = useServerFn(nextUnnormalizedVideo);
  const replaceFn = useServerFn(replaceMyPostMedia);
  const skipFn = useServerFn(markMyPostNormalized);
  const nextCommunityFn = useServerFn(nextCommunityVideoToNormalize);
  const submitCommunityFn = useServerFn(submitCommunityNormalizedMedia);
  const skipCommunityFn = useServerFn(markCommunityVideoUnprocessable);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [mode, setMode] = useState<"own" | "community">("own");
  const attempts = useRef<Map<string, number>>(new Map());
  const communityDoneRef = useRef(0);
  const COMMUNITY_MAX_PER_SESSION = 6;
  const runningRef = useRef(false);
  const cancelledRef = useRef(false);
  // Stops the current run's download when the app gets busy (spec 5.9).
  const abortRef = useRef<AbortController | null>(null);

  // The create flow opened or a post started uploading: stop the encode and the download.
  useEffect(() => {
    if (!user) return;
    return subscribeUploadBusy(() => {
      if (!isUploadBusy() || !runningRef.current) return;
      abortRef.current?.abort();
      abortTranscode();
    });
  }, [user]);

  useEffect(() => {
    if (!user) return;
    cancelledRef.current = false;

    const tick = async () => {
      if (runningRef.current || cancelledRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (isUploadBusy()) return;
      runningRef.current = true;
      const run = new AbortController();
      abortRef.current = run;
      try {
        // Prefer own un-normalized videos first; fall back to helping
        // normalize other creators' laggy uploads (capped per session).
        const own = await nextFn();
        if (own.post) {
          setMode("own");
          setRemaining((r) => (r === 0 || r === null ? 1 : r));
          await processOwn(own.post, run.signal);
          return;
        }
        if (communityDoneRef.current >= COMMUNITY_MAX_PER_SESSION) {
          setRemaining(0);
          return;
        }
        if (COMMUNITY_GATE && !communityGateOpen(readDeviceSignals())) {
          setRemaining(0);
          return;
        }
        const comm = await nextCommunityFn();
        if (!comm.post) {
          setRemaining(0);
          return;
        }
        setMode("community");
        setRemaining(1);
        await processCommunity(comm.post, run.signal);
      } catch {
        /* transient; try again next tick */
      } finally {
        runningRef.current = false;
        if (abortRef.current === run) abortRef.current = null;
      }
    };

    const runTranscode = async (
      fetchUrl: string,
      filename: string,
      signal: AbortSignal,
    ): Promise<{ path: string } | null> => {
      const resp = await fetch(fetchUrl, { signal });
      if (!resp.ok) throw new Error(`fetch ${resp.status}`);
      const blob = await resp.blob();
      if (blob.size > MAX_VIDEO_BYTES) return null; // too big to process
      const inputFile = new File([blob], filename, {
        type: blob.type || "video/mp4",
      });
      const out = await transcodeToMp4(inputFile, (p) => setProgress(Math.round(p * 100)));
      const newPath = `${user!.id}/${Date.now()}-norm.mp4`;
      const up = await supabase.storage.from(BUCKET).upload(newPath, out, {
        contentType: "video/mp4",
        upsert: false,
      });
      if (up.error) throw up.error;
      return { path: newPath };
    };

    const processOwn = async (
      post: {
        id: string;
        media_url: string;
        trailer_url: string | null;
        cover_url: string;
      },
      signal: AbortSignal,
    ) => {
      const attempt = (attempts.current.get(post.id) ?? 0) + 1;
      attempts.current.set(post.id, attempt);
      setBusy(true);
      setProgress(0);
      // A delete of this post stops the encode and the download first (create-v3 3.5).
      setNormalizerCurrent({
        postId: post.id,
        abort: () => {
          abortRef.current?.abort();
          abortTranscode();
        },
      });
      try {
        const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(post.media_url);
        const result = await runTranscode(
          pub.publicUrl,
          post.media_url.split("/").pop() ?? "in.mp4",
          signal,
        );
        if (!result) {
          await skipFn({ data: { post_id: post.id } });
          return;
        }
        await replaceFn({
          data: { post_id: post.id, media_url: result.path, trailer_url: result.path },
        });
        attempts.current.delete(post.id);
      } catch (err) {
        if (isTranscodeAbort(err)) {
          // Stopped because the app got busy: this attempt doesn't count.
          attempts.current.set(post.id, attempt - 1);
          return;
        }
        console.error("normalize (own) failed", err);
        if (attempt >= MAX_ATTEMPTS) {
          try { await skipFn({ data: { post_id: post.id } }); } catch { /* noop */ }
        }
      } finally {
        if (normalizerCurrentPostId() === post.id) setNormalizerCurrent(null);
        setBusy(false);
        setProgress(null);
      }
    };

    const processCommunity = async (
      post: {
        id: string;
        source_url: string;
        claim_token: string;
      },
      signal: AbortSignal,
    ) => {
      const attempt = (attempts.current.get(post.id) ?? 0) + 1;
      attempts.current.set(post.id, attempt);
      setBusy(true);
      setProgress(0);
      try {
        const result = await runTranscode(post.source_url, "source.mp4", signal);
        if (!result) {
          await skipCommunityFn({ data: { post_id: post.id, claim_token: post.claim_token } });
          communityDoneRef.current += 1;
          return;
        }
        await submitCommunityFn({
          data: { post_id: post.id, claim_token: post.claim_token, trailer_url: result.path },
        });
        communityDoneRef.current += 1;
        attempts.current.delete(post.id);
      } catch (err) {
        if (isTranscodeAbort(err)) {
          // Stopped because the app got busy: the claim expires on its own (10 minutes).
          attempts.current.set(post.id, attempt - 1);
          return;
        }
        console.error("normalize (community) failed", err);
        if (attempt >= MAX_ATTEMPTS) {
          try {
            await skipCommunityFn({ data: { post_id: post.id, claim_token: post.claim_token } });
          } catch { /* noop */ }
          communityDoneRef.current += 1;
        }
      } finally {
        setBusy(false);
        setProgress(null);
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

  if (!user || (!busy && remaining === 0)) return null;
  if (!busy) return null;

  const label = mode === "community" ? "Smoothing a video for the community" : "Smoothing older video";
  const detail = mode === "community"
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

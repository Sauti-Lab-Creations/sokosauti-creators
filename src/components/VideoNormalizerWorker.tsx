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
import { transcodeToMp4 } from "@/lib/transcode-video";
import { useSession } from "@/hooks/use-session";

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
  const COMMUNITY_MAX_PER_SESSION = 2;
  const runningRef = useRef(false);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (!user) return;
    cancelledRef.current = false;

    const tick = async () => {
      if (runningRef.current || cancelledRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      runningRef.current = true;
      try {
        // Prefer own un-normalized videos first; fall back to helping
        // normalize other creators' laggy uploads (capped per session).
        const own = await nextFn();
        if (own.post) {
          setMode("own");
          setRemaining((r) => (r === 0 || r === null ? 1 : r));
          await processOne(own.post, "own");
          return;
        }
        if (communityDoneRef.current >= COMMUNITY_MAX_PER_SESSION) {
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
        await processOne(comm.post, "community");
      } catch {
        /* transient; try again next tick */
      } finally {
        runningRef.current = false;
      }
    };

    const processOne = async (
      post: { id: string; media_url: string; trailer_url: string | null; cover_url: string },
      kind: "own" | "community",
    ) => {
      const attempt = (attempts.current.get(post.id) ?? 0) + 1;
      attempts.current.set(post.id, attempt);
      setBusy(true);
      setProgress(0);
      try {
        const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(post.media_url);
        const resp = await fetch(pub.publicUrl);
        if (!resp.ok) throw new Error(`fetch ${resp.status}`);
        const blob = await resp.blob();
        if (blob.size > 500 * 1024 * 1024) {
          if (kind === "own") await skipFn({ data: { post_id: post.id } });
          else await skipCommunityFn({ data: { post_id: post.id } });
          return;
        }
        const inputFile = new File([blob], post.media_url.split("/").pop() ?? "in.mp4", {
          type: blob.type || "video/mp4",
        });
        const out = await transcodeToMp4(inputFile, (p) => setProgress(Math.round(p * 100)));

        // Always write under the CURRENT user's folder — matches storage RLS
        // for both own posts and community helper uploads.
        const newPath = `${user!.id}/${Date.now()}-norm.mp4`;
        const up = await supabase.storage.from(BUCKET).upload(newPath, out, {
          contentType: "video/mp4",
          upsert: false,
        });
        if (up.error) throw up.error;

        if (kind === "own") {
          await replaceFn({
            data: { post_id: post.id, media_url: newPath, trailer_url: newPath },
          });
        } else {
          await submitCommunityFn({
            data: { post_id: post.id, trailer_url: newPath },
          });
          communityDoneRef.current += 1;
        }
        attempts.current.delete(post.id);
      } catch (err) {
        console.error("normalize failed", err);
        if (attempt >= MAX_ATTEMPTS) {
          try {
            if (kind === "own") await skipFn({ data: { post_id: post.id } });
            else await skipCommunityFn({ data: { post_id: post.id } });
          } catch { /* noop */ }
          if (kind === "community") communityDoneRef.current += 1;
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
    <div className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-3 text-xs text-foreground/90">
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
      <div className="flex-1">
        <p className="font-semibold">{label}…</p>
        <p className="text-muted-foreground">
          {detail}
          {progress !== null ? ` ${progress}%` : " starting"}
        </p>
      </div>
    </div>
  );
}

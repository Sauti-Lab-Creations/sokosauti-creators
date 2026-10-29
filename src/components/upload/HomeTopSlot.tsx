// Home's top slot, under the filter chips (spec S13, S16-a, R9): the posting row while a post
// uploads, then JustPosted once it is live. When the post goes live with the row on screen, the row
// holds its live look for 600 ms and crossfades into JustPosted; otherwise JustPosted simply
// appears. Both follow the chip filter ("All", or the post's topic). Home's ranked list leaves out
// the JustPosted post (`onShownPost`), so the ["posts", "home"] cache is never touched.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readJustPosted, writeJustPosted, type JustPosted as Shown } from "@/lib/create/persist";
import { uploadActions, useUploads } from "@/lib/upload/manager";
import { isPostingRowVisible } from "@/lib/upload/rowVisible";
import { cn } from "@/lib/utils";
import { useLowTier } from "./hooks";
import { JustPosted } from "./JustPosted";
import { PostingRow } from "./PostingRow";
import { UploadTray } from "./UploadTray";
import { CROSSFADE_MS, LIVE_ROW_MS, LOW_FADE_MS, fitsCategory, rowJobFor } from "./uploadUi";

/** The row's live moment: held on screen, then fading out over JustPosted. */
type Held = { id: string; phase: "live" | "out" };

export function HomeTopSlot({
  category,
  onShownPost,
}: {
  /** The active filter chip. */
  category: string;
  /** The post JustPosted shows (home's ranked list leaves it out), or null. */
  onShownPost: (postId: string | null) => void;
}) {
  const jobs = useUploads();
  const lowTier = useLowTier();
  const [held, setHeld] = useState<Held | null>(null);
  const [just, setJust] = useState<Shown | null>(null);
  const [trayJob, setTrayJob] = useState<string | null>(null);

  const rowJob = rowJobFor(jobs, category, held?.id ?? null);
  const rowId = useRef<string | null>(null);
  useEffect(() => {
    rowId.current = rowJob?.id ?? null;
  });

  // JustPosted comes back from this tab's session; it is read after mount (none on the server).
  useEffect(() => {
    setJust(readJustPosted());
  }, []);

  // A post went live: the row on screen holds its live look first; otherwise JustPosted at once.
  useEffect(
    () =>
      uploadActions.onEvent((e) => {
        if (e.type !== "live" && e.type !== "unsent") return;
        if (e.type === "live" && rowId.current === e.job.id && isPostingRowVisible()) {
          setHeld({ id: e.job.id, phase: "live" });
        } else {
          setJust(readJustPosted());
        }
      }),
    [],
  );

  const fade = lowTier ? LOW_FADE_MS : CROSSFADE_MS;
  useEffect(() => {
    if (!held) return;
    if (held.phase === "live") {
      const timer = setTimeout(() => {
        setJust(readJustPosted());
        setHeld({ id: held.id, phase: "out" });
      }, LIVE_ROW_MS);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => setHeld(null), fade);
    return () => clearTimeout(timer);
  }, [held, fade]);

  const shown = just && fitsCategory(category, just.topic) ? just : null;
  const shownId = shown?.id ?? null;
  useEffect(() => {
    onShownPost(shownId);
  }, [shownId, onShownPost]);

  const justJob = shown
    ? (jobs.find(
        (j) => j.postId === shown.id && (j.status === "live" || j.status === "live_unsent"),
      ) ?? null)
    : null;

  const gone = useCallback(() => {
    writeJustPosted(null);
    setJust(null);
    if (justJob?.status === "live") uploadActions.dismiss(justJob.id);
  }, [justJob]);

  // The feed card doesn't re-render with every progress tick of another upload.
  const justPosted = useMemo(
    () =>
      shown ? <JustPosted key={shown.id} postId={shown.id} job={justJob} onGone={gone} /> : null,
    [shown, justJob, gone],
  );

  if (!rowJob && !shown && trayJob === null) return null;
  // The held row fades out on top of the JustPosted that replaces it.
  const leaving = held?.phase === "out" && rowJob?.id === held.id;
  return (
    <div className="relative -mb-1 space-y-3">
      {rowJob && (
        <div
          className={cn(leaving && "pointer-events-none absolute inset-x-0 top-0 z-10")}
          aria-hidden={leaving || undefined}
          style={{ opacity: leaving ? 0 : 1, transition: `opacity ${fade}ms linear` }}
        >
          <PostingRow key={rowJob.id} job={rowJob} onOpen={setTrayJob} />
        </div>
      )}
      {justPosted}
      <UploadTray open={trayJob !== null} jobId={trayJob} onClose={() => setTrayJob(null)} />
    </div>
  );
}

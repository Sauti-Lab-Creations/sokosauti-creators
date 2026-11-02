// The posting row in home's top slot (spec S13): the post being uploaded, with real megabytes and
// time left, a 3 px bar, and a tap into the tray. When the post goes live the bar fills, the check
// draws in and the title says so (S16-a); home then turns the row into JustPosted. The row tells
// the pill and the handoff flight whether it is on screen (rowVisible.ts), and marks its thumbnail
// as the flight's target.
import { CloudOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FOCUS, PRESS } from "@/components/collab/ui";
import { haptic } from "@/lib/android/haptics";
import { pctOf, rowSubtitle, rowTitle } from "@/lib/upload/labels";
import { uploadActions } from "@/lib/upload/manager";
import { setPostingRowVisible } from "@/lib/upload/rowVisible";
import type { Job, JobStatus } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { useAnnouncer } from "./hooks";
import { BarFill, LiveCheck, Thumb } from "./parts";
import { barTone, jobThumb, spokenLabel } from "./uploadUi";

export type PostingRowProps = {
  /** The job the row speaks for (home's top slot shows the first pending one). */
  job: Job;
  /** Tap: opens the upload tray for this job. */
  onOpen(jobId: string): void;
};

/** The row counts as on screen when half of it shows between the header and the dock. */
const VISIBLE_MARGIN = "-76px 0px -88px 0px";

/**
 * Where the row shows no percentage on the right: the offline subtitle already carries it, and a
 * failed post isn't moving (the red dot and subtitle say so; the grey bar shows how far it got).
 */
const NO_PCT: readonly JobStatus[] = [
  "queued",
  "waiting_network",
  "failed",
  "live_unsent",
  "cancelled",
];

/** A red dot leads the subtitle of a post that stopped. */
const STOPPED: readonly JobStatus[] = ["paused", "failed", "live_unsent"];

export function PostingRow({ job, onOpen }: PostingRowProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      setPostingRowVisible(true);
      return () => setPostingRowVisible(false);
    }
    const io = new IntersectionObserver(
      ([e]) => {
        const on = e.isIntersecting && e.intersectionRatio >= 0.5;
        setVisible(on);
        setPostingRowVisible(on);
      },
      { threshold: [0, 0.5, 1], rootMargin: VISIBLE_MARGIN },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      setPostingRowVisible(false);
    };
  }, []);

  // Live while on screen: the check draws in and the phone buzzes `success` once.
  const live = job.status === "live";
  const before = useRef(job.status);
  const [drawCheck, setDrawCheck] = useState(false);
  useEffect(() => {
    if (before.current !== "live" && live) {
      haptic("success");
      setDrawCheck(true);
    }
    before.current = job.status;
  }, [job.status, live]);

  const said = useAnnouncer(job, visible);
  const pct = pctOf(job);
  const sub = rowSubtitle(job);
  const showPct = !live && !job.indeterminate && !NO_PCT.includes(job.status);

  return (
    <div
      ref={ref}
      className={cn(
        PRESS,
        "group relative flex h-[72px] w-full items-center gap-3 overflow-hidden rounded-xl bg-surface pl-3 pr-4 ring-1 ring-inset ring-hairline",
        live && "active:scale-100",
      )}
    >
      <button
        type="button"
        disabled={live}
        onClick={() => onOpen(job.id)}
        aria-label={spokenLabel(job)}
        className={cn("absolute inset-0 rounded-[inherit] disabled:cursor-default", FOCUS)}
      />
      {!live && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-white/8 opacity-0 transition-opacity duration-200 group-active:opacity-100 group-active:duration-100 motion-reduce:transition-none"
        />
      )}
      <Thumb
        {...jobThumb(job)}
        kind={job.kind}
        target="row"
        className="pointer-events-none h-[50px] w-10 rounded-[10px]"
      />
      <span aria-hidden className="pointer-events-none relative min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-5">{rowTitle(job)}</span>
        {sub ? (
          <span className="mt-0.5 flex items-center gap-1.5 text-[13px] leading-[18px] tabular-nums text-muted-foreground">
            {STOPPED.includes(job.status) && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-destructive" />
            )}
            {job.status === "waiting_network" && <CloudOff className="h-3.5 w-3.5 shrink-0" />}
            <span className="truncate">{sub}</span>
          </span>
        ) : null}
      </span>
      {job.status === "waiting_wifi" ? (
        <button
          type="button"
          onClick={() => uploadActions.allowMobileData(job.id)}
          className={cn(
            "relative -mr-2 inline-flex min-h-11 shrink-0 items-center rounded-full px-2 text-[13px] font-semibold text-primary",
            FOCUS,
          )}
        >
          {t("st.useData")}
        </button>
      ) : live ? (
        <LiveCheck draw={drawCheck} className="pointer-events-none relative" />
      ) : showPct ? (
        <span
          aria-hidden
          className="pointer-events-none relative shrink-0 text-[13px] font-semibold leading-[18px] tabular-nums"
        >
          {pct}%
        </span>
      ) : null}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-white/8"
      >
        <BarFill value={live ? 1 : pct / 100} tone={barTone(job)} />
      </span>
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  );
}

// The floating upload pill (spec S14), mounted in AppShell: while a post is uploading and home's
// posting row isn't on screen (other pages, home scrolled past the slot, Collabs), a pill above the
// dock shows its progress ring and state. It sits on the + button's centre line and moves with the
// dock's hide transform (`--dock-h`, `--dock-shift` from AppShell). Its thumbnail is the handoff
// flight's other target. Being always mounted with the shell, it also runs the app-wide reactions
// to a post going live or failing (useUploadEvents).
import { CloudOff } from "lucide-react";
import { FOCUS, PRESS } from "@/components/collab/ui";
import { pillState } from "@/lib/upload/labels";
import { useUploads } from "@/lib/upload/manager";
import { usePostingRowVisible } from "@/lib/upload/rowVisible";
import type { Job } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { useAnnouncer, useEntered, useLowTier, useUploadEvents } from "./hooks";
import { ProgressRing, Thumb, type RingLook } from "./parts";
import { jobThumb, LOW_FADE_MS, PILL_ANCHOR, spokenLabel } from "./uploadUi";

export type UploadPillProps = {
  /** Tap: opens the upload tray for the job the pill shows. */
  onOpen(jobId: string): void;
};

export function UploadPill({ onOpen }: UploadPillProps) {
  useUploadEvents();
  const jobs = useUploads();
  const rowVisible = usePostingRowVisible();
  const state = pillState(jobs);
  const lowTier = useLowTier();
  if (!state || rowVisible) return null;
  return (
    <Pill
      job={state.job}
      text={state.text}
      look={state.ring}
      pct={state.pct}
      offline={state.offline}
      lowTier={lowTier}
      onOpen={onOpen}
    />
  );
}

function Pill({
  job,
  text,
  look,
  pct,
  offline,
  lowTier,
  onOpen,
}: {
  job: Job;
  text: string;
  look: RingLook;
  pct: number;
  offline: boolean;
  lowTier: boolean;
  onOpen(jobId: string): void;
}) {
  const entered = useEntered();
  const said = useAnnouncer(job, true);
  return (
    <div className="fixed z-[45]" style={PILL_ANCHOR}>
      <div
        style={{
          opacity: entered ? 1 : 0,
          transform: entered || lowTier ? "none" : "scale(0.96)",
          transformOrigin: "0 50%",
          transition: lowTier
            ? `opacity ${LOW_FADE_MS}ms linear`
            : "opacity 150ms linear, transform 150ms cubic-bezier(0.05, 0.7, 0.1, 1)",
        }}
      >
        <button
          type="button"
          onClick={() => onOpen(job.id)}
          aria-label={spokenLabel(job)}
          className={cn(
            PRESS,
            FOCUS,
            "flex h-12 max-w-[min(calc(100vw-100px),380px)] items-center gap-2.5 rounded-full bg-popover/96 pl-1 pr-4 text-left shadow-card ring-1 ring-white/8",
          )}
        >
          <ProgressRing pct={pct} look={look}>
            <Thumb
              {...jobThumb(job)}
              kind={job.kind}
              target="pill"
              className="h-9 w-9 rounded-full"
            />
          </ProgressRing>
          {offline && (
            <CloudOff aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <span aria-hidden className="truncate text-sm font-semibold leading-5 tabular-nums">
            {text}
          </span>
        </button>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  );
}

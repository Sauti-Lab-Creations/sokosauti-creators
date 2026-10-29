// The upload tray (spec S15 and 5.8): opened from the posting row or the pill, a sheet with the
// post's thumbnail, real progress and megabytes, the Wi-Fi only switch on mobile data, and "Stop
// posting". When a post stopped, the meta line and switch give way to its failure block: what
// happened in plain words and the actions that fix it (errors.ts). Several posts list under the one
// shown. Back closes it (useBackToClose). Actions that open the composer or another page wait for
// the tray's own history entry to go first, so the two never pop each other's.
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { CollabSheet } from "@/components/collab/CollabSheet";
import {
  BTN_DANGER,
  BTN_GRADIENT,
  BTN_QUIET,
  BTN_SECONDARY,
  EYEBROW,
  FOCUS,
} from "@/components/collab/ui";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { chooseAgain, editUpload } from "@/components/create/createStore";
import { haptic } from "@/lib/android/haptics";
import { SAFETY_EMAIL } from "@/lib/reports";
import { failActionLabel, failureCopy, type FailAction } from "@/lib/upload/errors";
import {
  pctOf,
  pendingJobs,
  progressA11y,
  rowSubtitle,
  rowTitle,
  trayHeader,
  trayMeta,
} from "@/lib/upload/labels";
import { uploadActions, useUploads } from "@/lib/upload/manager";
import { isCellular, wifiOnlyOffered } from "@/lib/upload/netPolicy";
import { canCancel, isActive, type Job } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { useConnectionType } from "./hooks";
import { BarFill, Thumb } from "./parts";
import { barTone, failCodeFor } from "./uploadUi";

export type UploadTrayProps = {
  open: boolean;
  /** The job to show first, or null for the list of every job. */
  jobId: string | null;
  onClose(): void;
};

/** If the tray's history entry never reports back, the next step runs after this long anyway. */
const LEAVE_FALLBACK_MS = 400;

/** The primary action is the screen's one gradient button; the rest step down. */
const ACTION_CLASS = [BTN_GRADIENT, BTN_SECONDARY, cn(BTN_QUIET, "w-full")];

/** "Stop posting" is never the primary action, and always reads as destructive. */
const STOP_CLASS = cn(BTN_QUIET, "w-full text-destructive");

export function UploadTray({ open, jobId, onClose }: UploadTrayProps) {
  const navigate = useNavigate();
  const jobs = useUploads();
  const conn = useConnectionType();
  const [picked, setPicked] = useState<string | null>(null);
  const [stopFor, setStopFor] = useState<string | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (open) setPicked(null);
  }, [open, jobId]);
  useBackToClose(open, onClose);

  const pending = pendingJobs(jobs);
  const id = picked ?? jobId ?? (pending.length === 1 ? pending[0].id : null);
  const job = id ? (jobs.find((j) => j.id === id) ?? null) : null;
  const others = pending.filter((j) => j.id !== job?.id);

  // Nothing left to show: the post went live (its live moment takes over), was stopped, or every
  // post finished.
  const empty = job ? job.status === "live" || job.status === "cancelled" : pending.length === 0;
  useEffect(() => {
    if (open && empty) close.current();
  }, [open, empty]);

  /** Closes the tray, then runs `next` once the tray's history entry is gone. */
  const leaveThen = (next: () => void) => {
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      window.removeEventListener("popstate", onPop, true);
      clearTimeout(timer);
      next();
    };
    // Registered before the tray's own clean-up listener, so it hears that pop first.
    const onPop = () => setTimeout(run, 0);
    window.addEventListener("popstate", onPop, true);
    const timer = setTimeout(run, LEAVE_FALLBACK_MS);
    onClose();
  };

  const act = (action: FailAction, j: Job) => {
    switch (action) {
      case "retry":
        uploadActions.retry(j.id);
        return;
      case "retryWifi":
        uploadActions.setWifiOnly(j.id, true);
        uploadActions.retry(j.id);
        return;
      case "stop":
        setStopFor(j.id);
        return;
      case "discard":
        uploadActions.cancel(j.id);
        onClose();
        return;
      case "choose":
      case "chooseAgain":
        // The picker still opens inside the tap's activation (about 5 s).
        leaveThen(() => chooseAgain(j.id));
        return;
      case "edit":
        leaveThen(() => editUpload(j.id));
        return;
      case "signin":
        leaveThen(() => void navigate({ to: "/auth", search: { mode: "signin" } }));
        return;
      case "openCollabs":
        leaveThen(() => void navigate({ to: "/collaborations" }));
        return;
      case "sendAgain":
        uploadActions.sendAgain(j.id);
        return;
      case "email":
        // A mailto link: the tray stays.
        return;
    }
  };

  const header = job ? trayHeader(job) : null;
  const stopping = stopFor ? jobs.find((j) => j.id === stopFor) : undefined;
  const showStop = !!job && !failCodeFor(job) && canCancel(job.status);

  return (
    <CollabSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={header?.title ?? t("tray.list.title")}
      description={header?.description}
      footer={
        showStop && job ? (
          <button type="button" onClick={() => setStopFor(job.id)} className={BTN_DANGER}>
            {t("tray.stop")}
          </button>
        ) : undefined
      }
    >
      {job ? <JobDetail job={job} conn={conn} title={header?.title ?? ""} onAction={act} /> : null}
      {others.length > 0 && (
        <section className={cn(job && "mt-6")}>
          {job && <h3 className={EYEBROW}>{t("tray.more")}</h3>}
          <ul className={cn("divide-y divide-border/60", job && "mt-1")}>
            {others.map((o) => (
              <li key={o.id}>
                <JobListRow job={o} onOpen={() => setPicked(o.id)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <AlertDialog.Root
        open={!!stopping}
        onOpenChange={(next) => {
          if (!next) setStopFor(null);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-[110] bg-black/70 motion-reduce:animate-none" />
          <AlertDialog.Content className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[120] mx-auto max-w-[440px] rounded-3xl bg-background p-5 shadow-2xl ring-1 ring-border focus:outline-none">
            <AlertDialog.Title className="font-display text-[20px] font-bold leading-[26px] tracking-tight">
              {t("stop.title")}
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-[15px] leading-[22px] text-muted-foreground">
              {t("stop.body")}
            </AlertDialog.Description>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <AlertDialog.Cancel className={BTN_SECONDARY}>{t("stop.keep")}</AlertDialog.Cancel>
              <AlertDialog.Action
                className={BTN_DANGER}
                onClick={() => {
                  if (stopping) uploadActions.cancel(stopping.id);
                  setStopFor(null);
                  if (stopping?.id === job?.id) onClose();
                }}
              >
                {t("stop.stop")}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </CollabSheet>
  );
}

/** One post in the tray: thumbnail and progress, then the Wi-Fi switch or its failure block. */
function JobDetail({
  job,
  conn,
  title,
  onAction,
}: {
  job: Job;
  conn: string | undefined;
  title: string;
  onAction: (action: FailAction, job: Job) => void;
}) {
  const switchId = useId();
  const pct = pctOf(job);
  const code = failCodeFor(job);
  const cellular = isCellular(conn);
  const fail = code
    ? failureCopy(code, {
        kind: job.kind,
        photos: job.photos,
        collab: job.collab,
        pct: job.displayPct,
        cellular,
      })
    : null;
  const meta = job.status === "uploading" && !job.indeterminate ? trayMeta(job) : rowSubtitle(job);
  const wifiSwitch = !fail && cellular && wifiOnlyOffered(conn) && isActive(job.status);

  return (
    <div className="pt-1">
      <div className="flex items-center gap-4">
        <Thumb url={job.thumbUrl} kind={job.kind} className="h-20 w-16 rounded-md" />
        <div className="min-w-0 flex-1">
          <div
            role="progressbar"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-valuetext={progressA11y(job)}
            className="h-2 overflow-hidden rounded-full bg-surface-elevated"
          >
            <BarFill value={pct / 100} tone={barTone(job)} />
          </div>
          {!fail && meta ? (
            <p className="mt-2 text-[13px] leading-[18px] tabular-nums text-muted-foreground">
              {meta}
            </p>
          ) : null}
        </div>
      </div>

      {wifiSwitch && (
        <label
          htmlFor={switchId}
          className="mt-5 flex min-h-16 cursor-pointer items-center gap-3 border-t border-border/60 pt-4"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold leading-5">{t("tray.wifiOnly")}</span>
            <span className="mt-0.5 block text-pretty text-[13px] leading-[18px] text-muted-foreground">
              {t("tray.wifiOnly.sub")}
            </span>
          </span>
          <SwitchPrimitive.Root
            id={switchId}
            checked={job.wifiOnly}
            onCheckedChange={(on) => {
              haptic("tick");
              uploadActions.setWifiOnly(job.id, on);
            }}
            className="relative h-8 w-[52px] shrink-0 rounded-full bg-surface-elevated ring-2 ring-inset ring-foreground/40 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-primary data-[state=checked]:bg-foreground data-[state=checked]:ring-foreground motion-reduce:transition-none"
          >
            <SwitchPrimitive.Thumb className="block h-4 w-4 translate-x-2 rounded-full bg-foreground/70 transition-transform duration-200 data-[state=checked]:h-6 data-[state=checked]:w-6 data-[state=checked]:translate-x-[24px] data-[state=checked]:bg-background motion-reduce:transition-none" />
          </SwitchPrimitive.Root>
        </label>
      )}

      {fail && (
        <div className="mt-5" role="alert">
          <h3 className="font-display text-[17px] font-bold leading-[22px]">{fail.title}</h3>
          <p className="mt-1 text-[15px] leading-[22px] text-muted-foreground">{fail.body}</p>
          <div className="mt-4 flex flex-col gap-2">
            {fail.actions.map((action, i) => {
              const className =
                action === "stop" ? STOP_CLASS : ACTION_CLASS[Math.min(i, ACTION_CLASS.length - 1)];
              const label = failActionLabel(action, { kind: job.kind, photos: job.photos });
              return action === "email" ? (
                <a key={action} href={`mailto:${SAFETY_EMAIL}`} className={className}>
                  {label}
                </a>
              ) : (
                <button
                  key={action}
                  type="button"
                  onClick={() => onAction(action, job)}
                  className={className}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Another post in the tray: a 64 px row like the posting row; a tap shows its details. */
function JobListRow({ job, onOpen }: { job: Job; onOpen: () => void }) {
  const sub = rowSubtitle(job);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn("flex h-16 w-full items-center gap-3 rounded-md text-left", FOCUS)}
    >
      <Thumb url={job.thumbUrl} kind={job.kind} className="h-[50px] w-10 rounded-[10px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-5">{rowTitle(job)}</span>
        {sub ? (
          <span className="mt-0.5 block truncate text-[13px] leading-[18px] tabular-nums text-muted-foreground">
            {sub}
          </span>
        ) : null}
      </span>
      {!job.indeterminate && job.status !== "queued" ? (
        <span className="shrink-0 text-[13px] font-semibold leading-[18px] tabular-nums">
          {pctOf(job)}%
        </span>
      ) : null}
    </button>
  );
}

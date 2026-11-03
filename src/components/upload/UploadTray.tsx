// The upload tray (spec S15 and 5.8): opened from the posting row or the pill, a sheet with the
// post's thumbnail, real progress and megabytes, the Wi-Fi only switch on mobile data, and "Stop
// posting". When a post stopped, the meta line and switch give way to its failure block: what
// happened in plain words and the actions that fix it (errors.ts). Several posts list under the one
// shown. Back closes it (useBackToClose). Actions that open the composer or another page wait for
// the tray's own history entry to go first, so the two never pop each other's.
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { CollabSheet } from "@/components/collab/CollabSheet";
import { BTN_GRADIENT, BTN_QUIET, BTN_SECONDARY, EYEBROW, FOCUS } from "@/components/collab/ui";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { chooseAgain, editUpload } from "@/components/create/createStore";
import { M3Switch } from "@/components/create/M3Switch";
import { THEME_COLORS, pushThemeColor } from "@/lib/android/themeColor";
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
import { barTone, failCodeFor, jobThumb, stopTarget } from "./uploadUi";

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

/**
 * "Stop posting" is never the primary action, and always reads as destructive: the same quiet red
 * text in the footer and in a failure block.
 */
const STOP_CLASS = cn(BTN_QUIET, "w-full text-destructive");

/** The Stop dialog's text buttons, as in the composer's M3 dialogs (MixedDialog, FirstPostAck). */
const DIALOG_BTN = cn(
  "relative inline-flex min-h-12 items-center rounded-full px-3 text-sm font-semibold",
  FOCUS,
  STATE_LAYER,
);

export function UploadTray({ open, jobId, onClose }: UploadTrayProps) {
  const navigate = useNavigate();
  const jobs = useUploads();
  const conn = useConnectionType();
  const [picked, setPicked] = useState<string | null>(null);
  const [stopFor, setStopFor] = useState<string | null>(null);
  /** A Stop came too late: the post was already being created. */
  const [tooLate, setTooLate] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setTooLate(false);
  }, [open, jobId]);
  useBackToClose(open, onClose);
  useEffect(() => (open ? pushThemeColor(THEME_COLORS.sheet) : undefined), [open]);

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
      case "tryAgain":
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
  // The Stop dialog stays only while its post can still be stopped. If the post reached creating
  // while it was open (it may be live now), it closes and says so, rather than offer a Stop that
  // would do nothing while the tray closed as if it had worked.
  const stopping = stopTarget(jobs, stopFor);
  const stoppingGone = stopFor !== null && !stopping;
  const stoppingMovedOn = stoppingGone && jobs.some((j) => j.id === stopFor);
  useEffect(() => {
    if (!stoppingGone) return;
    setStopFor(null);
    if (stoppingMovedOn) setTooLate(true);
  }, [stoppingGone, stoppingMovedOn]);
  const showStop = !!job && !failCodeFor(job) && canCancel(job);

  return (
    <CollabSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={header?.title ?? t("tray.list.title")}
      description={header?.description}
      contentClassName="bg-popover"
      footer={
        showStop && job ? (
          <button type="button" onClick={() => setStopFor(job.id)} className={STOP_CLASS}>
            {t("tray.stop")}
          </button>
        ) : undefined
      }
    >
      {job ? <JobDetail job={job} conn={conn} title={header?.title ?? ""} onAction={act} /> : null}
      {tooLate && (
        <p role="status" className="mt-4 text-[13px] leading-[18px] text-muted-foreground">
          {t("stop.tooLate")}
        </p>
      )}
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
          <AlertDialog.Overlay className="fixed inset-0 z-[110] bg-scrim motion-reduce:animate-none" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[120] w-[312px] max-w-[calc(100%-32px)] -translate-x-1/2 -translate-y-1/2 rounded-[28px] bg-surface-elevated p-6 focus:outline-none">
            <AlertDialog.Title className="font-display text-[20px] font-bold leading-[26px]">
              {t("stop.title")}
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-3 text-[15px] leading-[22px] text-muted-foreground">
              {t("stop.body")}
            </AlertDialog.Description>
            <div className="mt-5 flex items-center justify-end gap-2">
              <AlertDialog.Cancel className={cn(DIALOG_BTN, "text-primary")}>
                {t("stop.keep")}
              </AlertDialog.Cancel>
              <AlertDialog.Action
                className={cn(DIALOG_BTN, "text-destructive")}
                onClick={() => {
                  if (!stopping) return;
                  const stopped = uploadActions.cancel(stopping.id);
                  setStopFor(null);
                  if (!stopped) {
                    setTooLate(true);
                    return;
                  }
                  if (stopping.id === job?.id) onClose();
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
  const labelId = useId();
  const subId = useId();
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
        sent: job.createSent,
        detail: job.error?.detail,
        edit: {
          muteOnly: !!job.draft?.mute && !job.draft?.trim,
          need: job.error?.need,
        },
      })
    : null;
  const meta = job.status === "uploading" && !job.indeterminate ? trayMeta(job) : rowSubtitle(job);
  const wifiSwitch = !fail && cellular && wifiOnlyOffered(conn) && isActive(job.status);

  return (
    <div className="pt-1">
      <div className="flex items-center gap-4">
        <Thumb {...jobThumb(job)} kind={job.kind} className="h-20 w-16 rounded-md" />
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
        <div className="mt-5 flex min-h-16 items-center gap-3 border-t border-border/60 pt-4">
          <span className="min-w-0 flex-1">
            <span id={labelId} className="block text-[15px] font-semibold leading-5">
              {t("tray.wifiOnly")}
            </span>
            <span
              id={subId}
              className="mt-0.5 block text-pretty text-[13px] leading-[18px] text-muted-foreground"
            >
              {t("tray.wifiOnly.sub")}
            </span>
          </span>
          {/* The composer's switch (S5-j), so the one setting looks the same in both places. */}
          <M3Switch
            checked={job.wifiOnly}
            labelledBy={labelId}
            describedBy={subId}
            onChange={(on) => uploadActions.setWifiOnly(job.id, on)}
            className="-mr-1"
          />
        </div>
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
      <Thumb {...jobThumb(job)} kind={job.kind} className="h-[50px] w-10 rounded-[10px]" />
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

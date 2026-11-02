import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, CheckCircle2, ChevronRight, Loader2, ShieldAlert, X } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { submitReport } from "@/lib/reports.functions";
import { userFacingMessage } from "@/lib/userFacingError";
import {
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  REPORT_TARGET_LABEL,
  SAFETY_EMAIL,
  SAFETY_MAILTO,
  type ReportReason,
  type ReportTarget,
} from "@/lib/reports";

export type ReportSubject = {
  type: ReportTarget;
  /** The reported row's id; null only for "other". */
  id: string | null;
  /** Shown under the title, e.g. "@amina" or "Comment by Amina". */
  name?: string;
  /** The choice when one sheet offers several things to report, e.g. "This post". */
  label?: string;
};

type Step = "subject" | "reason" | "details" | "done";

/**
 * React passes a portal's events up the component tree, not the page: a tap or a submit in the
 * sheet would otherwise reach the post viewer, the video under it, or the Settings form around
 * Account settings. Every event stops at the sheet.
 */
const stop = (e: SyntheticEvent) => e.stopPropagation();
const CONTAINED = {
  onSubmit: stop,
  onKeyDown: stop,
  onKeyUp: stop,
  onChange: stop,
  onInput: stop,
  onPointerDown: stop,
  onPointerUp: stop,
  onMouseDown: stop,
  onMouseUp: stop,
  onTouchStart: stop,
  onTouchEnd: stop,
  onDoubleClick: stop,
  onContextMenu: stop,
};

/**
 * The in-app Report sheet: pick what to report (when there is a choice), a reason and an optional
 * note, then send. Opens over everything (portal, above post and story viewers). Signed-out viewers
 * are offered sign-in or email.
 */
export function ReportSheet({
  subjects,
  onClose,
}: {
  subjects: ReportSubject[];
  onClose: () => void;
}) {
  const { user, loading } = useSession();
  const sendFn = useServerFn(submitReport);
  const [subject, setSubject] = useState<ReportSubject>(subjects[0]!);
  const [step, setStep] = useState<Step>(subjects.length > 1 ? "subject" : "reason");
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const send = useMutation({
    mutationFn: () =>
      sendFn({
        data: {
          target_type: subject.type,
          target_id: subject.type === "other" ? null : subject.id,
          reason: reason!,
          details: details.trim() || null,
        },
      }),
    onSuccess: () => setStep("done"),
  });

  // What opened the sheet, captured before the panel takes focus, so focus can go back to it.
  const opener = useRef<HTMLElement | null>(
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  );
  // A backdrop tap closes the sheet only when the press also started on the backdrop (selecting
  // text in the note and releasing outside must not lose it).
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    panelRef.current?.focus();
  }, [step]);

  // While open, the rest of the page is inert (no focus, no taps), so focus can't leave the sheet
  // (a chat's composer can't take it, and typing can't land in it). On close, focus goes back to
  // what opened the sheet.
  useEffect(() => {
    const root = rootRef.current;
    const back = opener.current;
    const made: Element[] = [];
    for (const el of Array.from(document.body.children)) {
      if (el !== root && !el.hasAttribute("inert")) {
        el.setAttribute("inert", "");
        made.push(el);
      }
    }
    return () => {
      for (const el of made) el.removeAttribute("inert");
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  if (typeof document === "undefined") return null;

  const what = REPORT_TARGET_LABEL[subject.type];
  const title =
    step === "subject"
      ? "Report"
      : subject.type === "other"
        ? "Report a safety concern"
        : `Report ${what}`;
  const urgent = reason === "child_safety";
  // Our refusals (ReportError) keep their words; anything else, a dropped connection included,
  // reads as our own sentence, never an error's text (user-safe-errors).
  const error = send.error
    ? userFacingMessage(
        send.error,
        `Couldn't send your report. Please try again, or email ${SAFETY_EMAIL}.`,
      )
    : null;

  return createPortal(
    <div
      ref={rootRef}
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 sm:items-center"
      {...CONTAINED}
      // Escape is handled here: the events stop at the sheet, so a document listener never hears it.
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !send.isPending) onClose();
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && pressedBackdrop.current && !send.isPending) onClose();
        pressedBackdrop.current = false;
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-3xl bg-background text-foreground shadow-2xl ring-1 ring-border/60 focus:outline-none sm:rounded-3xl"
      >
        <header className="flex items-center gap-2 border-b border-border px-4 py-3">
          {step === "details" || (step === "reason" && subjects.length > 1) ? (
            <button
              type="button"
              onClick={() => setStep(step === "details" ? "reason" : "subject")}
              aria-label={step === "details" ? "Back to reasons" : "Back"}
              className="grid h-9 w-9 place-items-center rounded-full bg-surface"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="font-display text-base font-bold leading-tight">
              {step === "done"
                ? send.data?.duplicate
                  ? "Already reported"
                  : "Report sent"
                : title}
            </h2>
            {subject.name && step !== "done" && step !== "subject" ? (
              <p className="truncate text-xs text-muted-foreground">{subject.name}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={send.isPending}
            aria-label="Close"
            className="grid h-9 w-9 place-items-center rounded-full bg-surface disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-4">
          {loading && !user ? (
            <Loader2
              className="mx-auto my-8 h-6 w-6 animate-spin text-primary"
              aria-label="Loading"
            />
          ) : !user ? (
            <SignedOut />
          ) : step === "subject" ? (
            <>
              <p className="text-sm text-muted-foreground">What do you want to report?</p>
              <ul className="mt-3 space-y-2">
                {subjects.map((s) => (
                  <li key={`${s.type}:${s.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setSubject(s);
                        setStep("reason");
                      }}
                      className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-left transition hover:brightness-110 active:scale-[0.99]"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">
                          {s.label ?? `This ${REPORT_TARGET_LABEL[s.type]}`}
                        </span>
                        {s.name ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {s.name}
                          </span>
                        ) : null}
                      </span>
                      <ChevronRight
                        className="h-4 w-4 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : step === "reason" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Why are you reporting this? We don&apos;t tell the person who reported them.
              </p>
              <ul className="mt-3 space-y-2">
                {REPORT_REASONS.map((r) => {
                  const cs = r.id === "child_safety";
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setReason(r.id);
                          send.reset();
                          setStep("details");
                        }}
                        className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition active:scale-[0.99] ${
                          cs
                            ? "bg-destructive/10 ring-1 ring-inset ring-destructive/40"
                            : "bg-surface hover:brightness-110"
                        }`}
                      >
                        {cs ? (
                          <ShieldAlert className="h-5 w-5 shrink-0 text-destructive" aria-hidden />
                        ) : null}
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{r.label}</span>
                          <span className="block text-xs text-muted-foreground">{r.hint}</span>
                        </span>
                        <ChevronRight
                          className="h-4 w-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-4 text-xs text-muted-foreground">
                Read our{" "}
                <Link
                  to="/child-safety"
                  className="font-semibold text-primary underline underline-offset-2"
                  onClick={onClose}
                >
                  child safety standards
                </Link>
                .
              </p>
            </>
          ) : step === "details" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!send.isPending) send.mutate();
              }}
            >
              <p className="rounded-2xl bg-surface px-4 py-3 text-sm font-semibold">
                {REPORT_REASONS.find((r) => r.id === reason)?.label}
              </p>
              {urgent ? <EmergencyNote /> : null}
              <label htmlFor={`${titleId}-details`} className="mt-4 block text-sm font-semibold">
                Anything else we should know?{" "}
                <span className="font-normal text-muted-foreground">(optional)</span>
              </label>
              <textarea
                id={`${titleId}-details`}
                value={details}
                onChange={(e) => setDetails(e.target.value.slice(0, REPORT_DETAILS_MAX))}
                rows={4}
                placeholder="What happened, and where"
                className="mt-2 w-full resize-none rounded-2xl bg-surface px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
              />
              <p className="mt-1 text-right text-[11px] tabular-nums text-muted-foreground">
                {details.length}/{REPORT_DETAILS_MAX}
              </p>
              {urgent ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {subject.type === "other"
                    ? "Tell us where you saw it: the username, a link, and when. Please don't send, save or share the material itself."
                    : "Please don't screenshot, save or share the material. Reporting it here is enough: we keep a copy for the authorities."}
                </p>
              ) : null}
              {error ? (
                <p
                  role="alert"
                  className="mt-3 rounded-2xl bg-destructive/10 px-3.5 py-2.5 text-sm ring-1 ring-inset ring-destructive/40"
                >
                  {error}
                </p>
              ) : null}
              <button
                type="submit"
                disabled={send.isPending}
                className="mt-4 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 text-sm font-bold text-primary-foreground transition active:scale-[0.98] disabled:opacity-60"
              >
                {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {send.isPending ? "Sending…" : "Send report"}
              </button>
            </form>
          ) : (
            <div className="flex flex-col items-center pt-2 text-center">
              <CheckCircle2 className="h-10 w-10 text-primary" aria-hidden />
              <p className="mt-3 text-base font-bold">
                {send.data?.duplicate ? "You've already reported this" : "Thanks for telling us"}
              </p>
              {send.data?.duplicate ? (
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                  {send.data.noteAdded
                    ? "Your earlier report is still open, and we've added your new note to it."
                    : send.data.noteDropped
                      ? `Your earlier report is still open with our team. You've added to it several times this hour, so this note wasn't added: please send it again later, or email ${SAFETY_EMAIL}.`
                      : "Your earlier report is still open with our team."}
                </p>
              ) : null}
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                {urgent
                  ? "Child safety reports go straight to our safety team and are reviewed first, within 24 hours. If the content breaks our standards we remove it, suspend the account and report it to the authorities."
                  : "Our team will review it. If it breaks our Terms we remove it, and we may suspend the account."}
              </p>
              {urgent ? <EmergencyNote /> : null}
              <button
                type="button"
                onClick={onClose}
                className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-surface-elevated px-6 text-sm font-bold"
              >
                Done
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function EmergencyNote() {
  return (
    <p className="mt-3 rounded-2xl bg-destructive/10 px-4 py-3 text-left text-xs leading-relaxed ring-1 ring-inset ring-destructive/30">
      <span className="font-bold">If a child is in immediate danger,</span> call the police now: 999
      or 112 in Kenya, or your local emergency number. In Kenya you can also call Childline on 116,
      free, any time.
    </p>
  );
}

function SignedOut() {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Sign in to report this, so we can follow up with you if we need to.
      </p>
      <Link
        to="/auth"
        className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl bg-primary px-6 font-bold text-primary-foreground"
      >
        Sign in to report
      </Link>
      <p className="text-muted-foreground">
        No account? Email{" "}
        <a href={SAFETY_MAILTO} className="font-semibold text-primary underline underline-offset-2">
          {SAFETY_EMAIL}
        </a>{" "}
        with a link to what you saw.
      </p>
      <EmergencyNote />
    </div>
  );
}

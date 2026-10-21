import { useState } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Briefcase, Check, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { cardLabel, railLabel, type CardView, type CollabAction } from "@/lib/collab/view";
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_QUIET,
  BTN_SECONDARY,
  CARD,
  DOT,
  FOCUS,
  GROUP,
  TONE,
} from "./ui";

const ACTION_LABEL: Record<CollabAction, string> = {
  accept: "Accept invite",
  decline: "Decline",
  upload: "Upload content",
  upload_changes: "Upload changes",
  links: "Add post links",
  add_account: "Add M-Pesa or bank",
  check_account: "Check payout account",
};

/** The brand's logo, its initials, or a briefcase when the brand is unknown. */
export function BrandLogo({
  view,
  size = 44,
}: {
  view: Pick<CardView, "logoUrl" | "initials">;
  size?: 36 | 44 | 56;
}) {
  const [failed, setFailed] = useState(false);
  const box = size === 56 ? "h-14 w-14" : size === 36 ? "h-9 w-9" : "h-11 w-11";
  const radius = size === 36 ? "rounded-xl" : "rounded-[14px]";
  if (view.logoUrl && !failed) {
    return (
      <img
        src={view.logoUrl}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={cn(box, radius, "shrink-0 object-cover ring-1 ring-inset ring-white/10")}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        box,
        radius,
        "grid shrink-0 place-items-center bg-primary/15 font-display font-bold text-primary",
        size === 36 ? "text-[13px]" : "text-[15px]",
      )}
    >
      {view.initials ?? <Briefcase className="h-[18px] w-[18px]" />}
    </span>
  );
}

/** Five segments: done, current (the brightest), upcoming. All green once paid. */
export function JourneyRail({
  rail,
  labelled = false,
}: {
  rail: { step: number; paid: boolean };
  /** Spell out "Step 2 of 5: Brand pays" under the rail. */
  labelled?: boolean;
}) {
  return (
    <div>
      <div role="img" aria-label={railLabel(rail)} className="grid grid-cols-5 items-center gap-1">
        {[1, 2, 3, 4, 5].map((i) => {
          const current = !rail.paid && i === rail.step;
          return (
            <span
              key={i}
              className={cn(
                "rounded-full transition-colors duration-300 motion-reduce:transition-none",
                current ? "h-1.5 bg-primary shadow-[0_0_10px_oklch(0.72_0.19_45/0.6)]" : "h-1",
                rail.paid
                  ? "bg-success"
                  : i < rail.step
                    ? "bg-primary/55"
                    : current
                      ? ""
                      : "bg-foreground/10",
              )}
            />
          );
        })}
      </div>
      {labelled && !rail.paid && (
        <p aria-hidden className="mt-1.5 text-[13px] leading-[18px] text-muted-foreground">
          {railLabel(rail)}
        </p>
      )}
    </div>
  );
}

/** The coloured dot and the status words. */
export function StageLine({
  view,
  className,
}: {
  view: Pick<CardView, "tone" | "status" | "pulse" | "spinner">;
  className?: string;
}) {
  const [dot, text] = TONE[view.tone];
  return (
    <p
      className={cn(
        "flex items-center gap-2 text-[13px] font-semibold leading-[18px]",
        text,
        className,
      )}
    >
      {view.spinner ? (
        <Loader2 className="h-3 w-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
      ) : (
        <span aria-hidden className={cn(DOT, dot, view.pulse && "motion-safe:animate-pulse")} />
      )}
      <span className="min-w-0">{view.status}</span>
    </p>
  );
}

/** At most one primary and one secondary action. */
export function CardActions({
  view,
  onAction,
  pending,
  className,
}: {
  view: Pick<CardView, "primary" | "secondary" | "secondaryQuiet">;
  onAction: (action: CollabAction) => void;
  pending?: CollabAction | null;
  className?: string;
}) {
  const { primary, secondary, secondaryQuiet } = view;
  if (!primary && !secondary) return null;
  const busy = !!pending;
  const label = (a: CollabAction) =>
    pending === a ? (
      <>
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
        <span className="sr-only">Saving…</span>
        <span aria-hidden>{ACTION_LABEL[a]}</span>
      </>
    ) : (
      ACTION_LABEL[a]
    );
  if (secondary && secondaryQuiet) {
    return (
      <div className={cn("relative z-10 flex flex-wrap items-center gap-2", className)}>
        {primary && (
          <button
            type="button"
            className={BTN_PRIMARY}
            disabled={busy}
            onClick={() => onAction(primary)}
          >
            {label(primary)}
          </button>
        )}
        <button
          type="button"
          className={cn(BTN_QUIET, "-ml-3")}
          onClick={() => onAction(secondary)}
        >
          {ACTION_LABEL[secondary]}
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    );
  }
  // Two actions share the row: tighter padding keeps "Upload content" on one line at 360px.
  const pair = primary && secondary ? "px-2.5 whitespace-nowrap" : "";
  return (
    <div
      className={cn(
        "relative z-10 grid gap-2",
        primary && secondary ? "grid-cols-2" : "grid-cols-1",
        className,
      )}
    >
      {primary && (
        <button
          type="button"
          className={cn(BTN_PRIMARY, pair)}
          disabled={busy}
          onClick={() => onAction(primary)}
        >
          {label(primary)}
        </button>
      )}
      {secondary && (
        <button
          type="button"
          className={cn(BTN_SECONDARY, pair)}
          disabled={busy}
          onClick={() => onAction(secondary)}
        >
          {label(secondary)}
        </button>
      )}
    </div>
  );
}

/** One active collab: who, what, where it is on the journey, and the next step. */
export function CollabCard({
  view,
  onOpen,
  onAction,
  pending,
}: {
  view: CardView;
  onOpen: () => void;
  onAction: (action: CollabAction) => void;
  pending?: CollabAction | null;
}) {
  // A new invite is the one card that carries the brand accent.
  const invite = view.stage === "invite";
  const ring =
    view.tone === "danger"
      ? "ring-destructive/35"
      : invite
        ? "ring-primary/40 shadow-glow"
        : view.tab === "todo"
          ? "ring-primary/20"
          : "ring-border/60";
  const sub = [view.deliverables, view.dates].filter(Boolean).join(" · ");
  return (
    <article className={cn(CARD, ring)}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={cardLabel(view)}
        className={cn("absolute inset-0 rounded-3xl", FOCUS)}
      />
      <div className="pointer-events-none relative">
        <div className="flex items-center gap-3">
          <BrandLogo view={view} />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-[15px] font-semibold leading-5">{view.brandTitle}</p>
            <p className="truncate text-[13px] leading-[18px] text-muted-foreground">
              {view.title}
            </p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </div>
        {(sub || view.amount) && (
          <div className="mt-3 flex items-end justify-between gap-3">
            <p className="min-w-0 text-[13px] leading-[18px] text-muted-foreground">{sub}</p>
            {view.amount && (
              <p className="shrink-0 text-right">
                <span className="block text-[13px] leading-[18px] text-muted-foreground">
                  {view.amount.label}
                </span>
                <span className="block font-display text-[17px] font-bold leading-[22px] tabular-nums">
                  {view.amount.text}
                </span>
              </p>
            )}
          </div>
        )}
        {view.rail && (
          <div className="mt-3">
            <JourneyRail rail={view.rail} />
          </div>
        )}
        <StageLine view={view} className="mt-3" />
        {view.quote && (
          <p className="mt-1 line-clamp-2 pl-4 text-[15px] leading-[22px] text-foreground">
            “{view.quote}”
          </p>
        )}
        {view.details.map((d) => (
          <p key={d} className="mt-0.5 pl-4 text-[13px] leading-[18px] text-muted-foreground">
            {d}
          </p>
        ))}
      </div>
      <div className="pointer-events-auto">
        <CardActions
          view={view}
          onAction={onAction}
          pending={pending}
          className={view.primary ? "mt-4" : "mt-1.5 -mb-2"}
        />
      </div>
    </article>
  );
}

/** A finished collab as one compact row: who, which brief and when, and how it ended. */
export function DoneRow({ view, onOpen }: { view: CardView; onOpen: () => void }) {
  const paid = view.stage === "paid" || view.stage === "paid_pi";
  // Dates first: they tell repeat collabs with one brand apart even when the brief is cut short.
  const brief = [view.period, view.title].filter(Boolean).join(" · ");
  const status =
    paid && view.doneAmount ? `${view.doneStatus} · ${view.doneAmount}` : view.doneStatus;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${view.brandTitle}, ${brief ? `${brief}, ` : ""}${status}. Open details`}
      className={cn(
        "flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-surface-elevated motion-reduce:transition-none",
        FOCUS,
        "focus-visible:ring-offset-0 focus-visible:ring-inset",
      )}
    >
      <BrandLogo view={view} size={36} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-[15px] font-semibold leading-5",
            !paid && "text-foreground/85",
          )}
        >
          {view.brandTitle}
        </span>
        {brief && (
          <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">
            {brief}
          </span>
        )}
        <span
          className={cn(
            "mt-0.5 flex items-center gap-1.5 text-[13px] leading-[18px]",
            paid ? "font-semibold text-success" : "text-muted-foreground",
          )}
        >
          {paid ? (
            <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={3} aria-hidden />
          ) : (
            <span aria-hidden className={cn(DOT, "bg-muted-foreground/50")} />
          )}
          <span className="min-w-0 truncate tabular-nums">{status}</span>
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

/** How many Done rows show before "Show N more". */
export const DONE_PAGE = 8;

/** The Done tab: the most recent finished collabs on one surface, the rest one tap away. */
export function DoneList({ views, onOpen }: { views: CardView[]; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? views : views.slice(0, DONE_PAGE);
  const rest = views.length - shown.length;
  return (
    <div>
      <ul className={GROUP}>
        {shown.map((v) => (
          <li key={v.id}>
            <DoneRow view={v} onOpen={() => onOpen(v.id)} />
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className={cn(BTN_QUIET, "mt-1 w-full")}
          aria-label={`Show ${rest} more finished collabs, ${views.length} in all`}
        >
          Show {rest} more
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** "Decline this invite?" — declining can't be undone from here. */
export function DeclineDialog({
  open,
  brand,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  brand: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[110] bg-black/70 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <AlertDialog.Content className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[120] mx-auto max-w-[440px] rounded-3xl bg-background p-5 shadow-2xl ring-1 ring-border focus:outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-4 motion-reduce:animate-none">
          <AlertDialog.Title className="font-display text-[20px] font-bold leading-[26px] tracking-tight">
            Decline this invite?
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-[15px] leading-[22px] text-muted-foreground">
            {brand} will see that you declined. You can't undo this here.
          </AlertDialog.Description>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <AlertDialog.Cancel className={BTN_SECONDARY}>Keep invite</AlertDialog.Cancel>
            <AlertDialog.Action className={BTN_DANGER} onClick={onConfirm}>
              Decline invite
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

import { Link } from "@tanstack/react-router";
import { Check, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ListingGap } from "@/lib/billing/listing-readiness";
import type { SetupKey, SetupStep } from "@/lib/collab/stage";
import { RATE_FIELDS } from "@/lib/collab/rates";
import { BTN_GRADIENT, FOCUS, PRESS } from "./ui";

type StepCopy = { title: string; body: string; cta: string };

function stepCopy(key: SetupKey, gaps: readonly ListingGap[]): StepCopy {
  switch (key) {
    case "rates":
      return {
        title: "Set your rates",
        body: "Brands book from your rates. Formats without a price can't be booked.",
        cta: "Set your rates",
      };
    case "payout":
      return {
        title: "Add where you get paid",
        body: "M-Pesa or bank. Brands can only pay in once you've added it.",
        cta: "Add M-Pesa or bank",
      };
    case "directory":
      return {
        title: "Finish your directory profile",
        body: `Brands find you by photo, niche and city. Add: ${gaps.map((g) => g.label).join(", ")}.`,
        cta: "Finish profile",
      };
  }
}

const SHELL =
  "relative overflow-hidden rounded-3xl bg-surface p-5 shadow-card ring-1 ring-inset ring-primary/25";

function Glow() {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(120%_80%_at_100%_0%,oklch(0.72_0.19_45/0.16),transparent_60%)]"
    />
  );
}

/**
 * "You're ready for brands": every step is done and no invite has come in yet.
 * While the creator is Unavailable, the one step that matters is switching back.
 */
export function ReadyCard({
  shareLabel,
  shareKind,
  onShare,
  unavailable = false,
  onSwitchAvailable,
}: {
  /** "Share booking link" / "Share profile link"; null when there is no handle. */
  shareLabel: string | null;
  shareKind: "booking" | "profile" | null;
  onShare: () => void;
  unavailable?: boolean;
  onSwitchAvailable?: () => void;
}) {
  if (unavailable && onSwitchAvailable) {
    return (
      <section aria-labelledby="setup-title" className={SHELL}>
        <Glow />
        <div className="relative">
          <h2
            id="setup-title"
            className="text-[12px] font-bold uppercase tracking-[0.12em] text-primary"
          >
            You're set up for brands
          </h2>
          <p className="mt-2 text-[15px] leading-[22px] text-foreground/90">
            Brands see “Not taking work” on your SokoSauti Creator Directory profile. Switch back
            when you're ready for new collabs.
          </p>
          <button type="button" onClick={onSwitchAvailable} className={cn(BTN_GRADIENT, "mt-4")}>
            Switch to Available
          </button>
        </div>
      </section>
    );
  }
  return (
    <section aria-labelledby="setup-title" className={SHELL}>
      <Glow />
      <div className="relative">
        <h2
          id="setup-title"
          className="text-[12px] font-bold uppercase tracking-[0.12em] text-primary"
        >
          You're ready for brands
        </h2>
        <p className="mt-2 text-[15px] leading-[22px] text-foreground/90">
          Share your {shareKind === "profile" ? "profile" : "booking"} link with brands you'd love
          to work with.
        </p>
        {shareLabel ? (
          <button type="button" onClick={onShare} className={cn(BTN_GRADIENT, "mt-4")}>
            {shareLabel}
          </button>
        ) : (
          <Link to="/settings" hash="profile" className={cn(BTN_GRADIENT, "mt-4")}>
            Add a handle in Settings
          </Link>
        )}
      </div>
    </section>
  );
}

/** The first-collab checklist: rates, where you get paid, directory profile. */
export function SetupCard({
  steps,
  done,
  pricedCount,
  accountText,
  gaps,
  hasCollabs = false,
  onStep,
}: {
  steps: SetupStep[];
  done: number;
  pricedCount: number;
  accountText: string | null;
  gaps: readonly ListingGap[];
  /** Collabs already exist: the checklist is no longer about the first one. */
  hasCollabs?: boolean;
  onStep: (key: Exclude<SetupKey, "directory">) => void;
}) {
  const open = steps.filter((s) => s.state === "open");
  const first = open[0];
  if (!first) return null;
  const doneText: Record<SetupKey, string> = {
    rates: `Rates set · ${pricedCount} of ${RATE_FIELDS.length} formats`,
    payout: accountText ?? "Payout account added",
    directory: "Directory profile complete",
  };
  const anchor = gaps[0]?.anchor ?? "profile";
  const firstCopy = stepCopy(first.key, gaps);
  const shown = steps.filter((s) => s.state !== "unknown");

  return (
    <section aria-labelledby="setup-title" className={SHELL}>
      <Glow />
      <div className="relative">
        <h2
          id="setup-title"
          className="text-[12px] font-bold uppercase tracking-[0.12em] text-primary"
        >
          {hasCollabs ? "Finish setting up" : "Get ready for your first collab"}
        </h2>
        <div className="mt-3 flex items-center gap-3">
          <div
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/10"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={3}
            aria-valuenow={done}
            aria-label="Setup progress"
          >
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${(done / 3) * 100}%` }}
            />
          </div>
          <span className="shrink-0 text-[13px] font-semibold tabular-nums text-muted-foreground">
            {done} of 3
          </span>
        </div>

        <ol className="mt-4 space-y-1">
          {shown.map((s, i) => {
            const n = steps.indexOf(s) + 1;
            const copy = stepCopy(s.key, gaps);
            if (s.state === "done") {
              return (
                <li key={s.key} className="flex min-h-11 items-center gap-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-success/15 text-success">
                    <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
                  </span>
                  <span className="min-w-0 truncate text-[15px] text-muted-foreground">
                    <span className="sr-only">Done: </span>
                    {doneText[s.key]}
                  </span>
                </li>
              );
            }
            const current = s === first;
            const number = (
              <span
                aria-hidden
                className={cn(
                  "grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-bold tabular-nums",
                  current
                    ? "bg-primary text-primary-foreground"
                    : "bg-foreground/10 text-foreground",
                )}
              >
                {n}
              </span>
            );
            if (current) {
              return (
                <li key={s.key} className={cn("flex gap-3 py-1.5", i > 0 && "pt-2")}>
                  {number}
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold leading-6">{copy.title}</p>
                    <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
                      {copy.body}
                    </p>
                  </div>
                </li>
              );
            }
            const rowCls = cn(
              "flex min-h-14 w-full items-center gap-3 rounded-2xl py-1.5 text-left",
              FOCUS,
            );
            const inner = (
              <>
                {number}
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-6">{copy.title}</span>
                  <span className="block text-[13px] leading-[18px] text-muted-foreground">
                    {copy.body}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              </>
            );
            return (
              <li key={s.key}>
                {s.key === "directory" ? (
                  <Link to="/settings" hash={anchor} className={rowCls}>
                    {inner}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => onStep(s.key as "rates" | "payout")}
                    className={rowCls}
                  >
                    {inner}
                  </button>
                )}
              </li>
            );
          })}
        </ol>

        {first.key === "directory" ? (
          <Link to="/settings" hash={anchor} className={cn(BTN_GRADIENT, "mt-4")}>
            {firstCopy.cta}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onStep(first.key as "rates" | "payout")}
            className={cn(BTN_GRADIENT, PRESS, "mt-4")}
          >
            {firstCopy.cta}
          </button>
        )}
      </div>
    </section>
  );
}

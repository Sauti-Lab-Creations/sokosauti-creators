import { useRef, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { Briefcase, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { TABS, type CollabTab } from "@/lib/collab/stage";
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, FOCUS, SEGMENT_ON } from "./ui";

const LABEL: Record<CollabTab, string> = { todo: "To do", waiting: "Waiting", done: "Done" };

export type RefreshBanner =
  { kind: "cached"; updated: string; onRetry: () => void } | { kind: "offline" } | null;

/** The sticky To do / Waiting / Done control and the panel under it. */
export function CollabTabs({
  tab,
  counts,
  onTab,
  banner,
  panelRef,
  children,
}: {
  tab: CollabTab;
  counts: Record<CollabTab, number>;
  onTab: (tab: CollabTab) => void;
  banner: RefreshBanner;
  panelRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = TABS.indexOf(tab);
    const next = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
    onTab(next);
    listRef.current?.querySelector<HTMLButtonElement>(`#tab-${next}`)?.focus();
  };
  return (
    <section id="collabs" aria-label="Your collabs" className="scroll-mt-24">
      {banner && (
        <p className="mb-2 flex min-h-11 items-center gap-2 text-[13px] leading-[18px] text-muted-foreground">
          {banner.kind === "offline" ? (
            <>
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
              <span>You're offline. This refreshes when you're back online.</span>
            </>
          ) : (
            <>
              <span className="min-w-0 flex-1">
                Couldn't refresh. Showing your last update from {banner.updated}.
              </span>
              <button
                type="button"
                onClick={banner.onRetry}
                className={cn(BTN_QUIET, "-mr-3 shrink-0")}
              >
                Try again
              </button>
            </>
          )}
        </p>
      )}
      <div className="sticky top-[76px] z-20 -mx-5 bg-background/95 px-5 py-2">
        <div
          ref={listRef}
          role="tablist"
          aria-label="Collab stage"
          onKeyDown={onKey}
          className="grid grid-cols-3 gap-1 rounded-2xl bg-surface p-1 ring-1 ring-inset ring-border/60"
        >
          {TABS.map((t) => {
            const active = t === tab;
            const count = counts[t];
            return (
              <button
                key={t}
                id={`tab-${t}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls="collabs-panel"
                tabIndex={active ? 0 : -1}
                onClick={() => onTab(t)}
                className={cn(
                  "flex min-h-11 items-center justify-center rounded-xl px-1 text-[14px] font-semibold transition-colors duration-200 motion-reduce:transition-none",
                  FOCUS,
                  "focus-visible:ring-offset-0",
                  active ? SEGMENT_ON : "text-muted-foreground",
                )}
              >
                {LABEL[t]}
                <span
                  className={cn(
                    "ml-1.5 min-w-5 rounded-full px-1.5 text-center text-[12px] font-bold leading-5 tabular-nums",
                    t === "todo" && count > 0
                      ? "bg-primary text-primary-foreground"
                      : active
                        ? "bg-foreground/15 text-foreground"
                        : "bg-surface-elevated text-muted-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div
        id="collabs-panel"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        tabIndex={-1}
        ref={panelRef}
        className="mt-2 space-y-3 focus:outline-none"
      >
        {children}
      </div>
    </section>
  );
}

function EmptyShell({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-3xl bg-surface px-5 py-7 text-center ring-1 ring-inset ring-border/60">
      <p className="font-display text-[17px] font-bold leading-[22px]">{title}</p>
      <p className="mx-auto mt-1.5 max-w-[30ch] text-[13px] leading-[18px] text-muted-foreground">
        {body}
      </p>
      {children && <div className="mt-4 space-y-1">{children}</div>}
    </div>
  );
}

/** What an empty tab says, with the one useful next step. */
export function TabEmpty({
  tab,
  waiting,
  onSeeWaiting,
  shareLabel,
  onShare,
}: {
  tab: CollabTab;
  waiting: number;
  onSeeWaiting: () => void;
  /** Offered when no invite has ever come in and there is a link to share. */
  shareLabel: string | null;
  onShare: () => void;
}) {
  if (tab === "todo") {
    return (
      <EmptyShell title="You're all caught up" body="New invites and work to deliver show up here.">
        {waiting > 0 && (
          <button type="button" onClick={onSeeWaiting} className={BTN_QUIET}>
            See {waiting} waiting
          </button>
        )}
        {shareLabel && (
          <button type="button" onClick={onShare} className={BTN_SECONDARY}>
            {shareLabel}
          </button>
        )}
      </EmptyShell>
    );
  }
  if (tab === "waiting") {
    return (
      <EmptyShell
        title="Nothing waiting"
        body="Collabs you've accepted or delivered wait here while the brand acts."
      />
    );
  }
  return (
    <EmptyShell title="No finished collabs yet" body="Paid and closed collabs are kept here." />
  );
}

/** Before the first booking: where invites will land and how Collabs work. */
export function FirstInviteCard() {
  return (
    <div className="rounded-3xl bg-surface px-5 py-8 text-center ring-1 ring-inset ring-border/60">
      <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-primary">
        <Briefcase className="h-6 w-6" aria-hidden />
      </span>
      <p className="mt-4 font-display text-[20px] font-bold leading-[26px]">
        Your first invite lands here
      </p>
      <p className="mx-auto mt-2 max-w-[32ch] text-[15px] leading-[22px] text-muted-foreground">
        Brands in the SokoSauti Creator Directory book you at your rates. You accept, deliver, and
        get paid when they approve.
      </p>
    </div>
  );
}

/** The bookings could not be loaded and nothing is cached. */
export function CollabsLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="rounded-3xl bg-surface px-5 py-7 text-center ring-1 ring-inset ring-border/60">
      <WifiOff className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden />
      <p className="mt-3 font-display text-[17px] font-bold leading-[22px]">
        We couldn't load your collabs.
      </p>
      <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
        Check your connection and try again.
      </p>
      <button type="button" onClick={onRetry} className={cn(BTN_PRIMARY, "mt-4")}>
        Try again
      </button>
    </div>
  );
}

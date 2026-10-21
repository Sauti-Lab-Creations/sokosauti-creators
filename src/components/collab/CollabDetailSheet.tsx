import { ChevronDown, Copy, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { PI_EXPLORER } from "@/components/collab/escrow";
import type { CollabAction, DetailView } from "@/lib/collab/view";
import { BrandLogo, CardActions, JourneyRail, StageLine } from "./CollabCard";
import { CollabSheet, SheetRow, SheetSection } from "./CollabSheet";
import { HowPayoutsBody } from "./HowPayoutsSheet";
import { FOCUS, SKELETON } from "./ui";

const ITEM_STATUS: Record<string, string> = {
  pending: "With the brand",
  approved: "Approved",
  revision_requested: "Changes requested",
  rejected: "Rejected",
};

function CopyButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground",
        FOCUS,
      )}
    >
      <Copy className="h-4 w-4" aria-hidden />
    </button>
  );
}

/** Everything about one collab: money, dates, the brief, what to deliver, and the next step. */
export function CollabDetailSheet({
  open,
  view,
  onOpenChange,
  onAction,
  pending,
  onCopy,
}: {
  open: boolean;
  view: DetailView | null;
  onOpenChange: (open: boolean) => void;
  onAction: (action: CollabAction) => void;
  pending?: CollabAction | null;
  onCopy: (text: string, what: "Campaign ID" | "Reference") => void;
}) {
  if (!view) return null;
  const { card } = view;
  // An expired invite is filed under Done but can still be declined.
  const hasActions =
    !!(card.primary || card.secondary) && (card.tab !== "done" || card.stage === "invite_expired");
  return (
    <CollabSheet
      open={open}
      onOpenChange={onOpenChange}
      leading={<BrandLogo view={card} size={56} />}
      title={card.brandTitle}
      description={card.title}
      headerExtra={
        <div className="mt-4 space-y-2.5">
          <StageLine view={card} />
          {card.rail && <JourneyRail rail={card.rail} labelled />}
        </div>
      }
      footer={
        hasActions ? <CardActions view={card} onAction={onAction} pending={pending} /> : undefined
      }
    >
      <SheetSection title="Money">
        <dl>
          {view.money.map((r) => (
            <SheetRow
              key={r.label}
              label={r.label}
              value={r.value}
              mono={r.mono}
              action={
                r.copy ? (
                  <CopyButton
                    label={`Copy ${r.label.toLowerCase()}`}
                    onClick={() => onCopy(r.copy!, "Reference")}
                  />
                ) : undefined
              }
            />
          ))}
        </dl>
        {view.piTx && (
          <a
            href={`${PI_EXPLORER}/${view.piTx}`}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "mt-1 inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-primary",
              FOCUS,
            )}
          >
            View the Pi payout on the block explorer
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        )}
        {view.notes.map((n) => (
          <p key={n} className="mt-2 line-clamp-3 text-[13px] leading-[18px] text-muted-foreground">
            {n}
          </p>
        ))}
      </SheetSection>

      {view.dates.length > 0 && (
        <SheetSection title="Dates">
          <dl>
            {view.dates.map((r) => (
              <SheetRow key={r.label} label={r.label} value={r.value} />
            ))}
          </dl>
        </SheetSection>
      )}

      {(view.brief.text || view.brief.whatToDeliver || view.brief.notes) && (
        <SheetSection title="Brief">
          <div className="space-y-3 text-[15px] leading-[22px] text-foreground/90">
            {view.brief.text && <p className="whitespace-pre-line">{view.brief.text}</p>}
            {view.brief.whatToDeliver && (
              <p className="whitespace-pre-line">
                <span className="font-semibold text-foreground">What to deliver: </span>
                {view.brief.whatToDeliver}
              </p>
            )}
            {view.brief.notes && (
              <p className="whitespace-pre-line">
                <span className="font-semibold text-foreground">{view.brief.notesLabel}: </span>
                {view.brief.notes}
              </p>
            )}
          </div>
        </SheetSection>
      )}

      {(view.deliver.length > 0 || view.links.status !== "none") && (
        <SheetSection title="What to deliver">
          <dl>
            {view.deliver.map((r) => (
              <SheetRow key={r.label} label={r.label} value={r.value} />
            ))}
            {view.links.status === "rows" &&
              view.links.rows.map((r) => (
                <SheetRow key={r.label} label={r.label} value={r.value} />
              ))}
          </dl>
          {view.links.status === "loading" && (
            <div className="space-y-3 py-2" aria-hidden>
              <span className={cn(SKELETON, "block h-4 w-3/4")} />
              <span className={cn(SKELETON, "block h-4 w-1/2")} />
            </div>
          )}
          {view.links.status === "error" && (
            <p className="py-2 text-[13px] text-muted-foreground">Couldn't load post links.</p>
          )}
        </SheetSection>
      )}

      {view.uploads.length > 0 && (
        <SheetSection title="Your uploads">
          <ul className="space-y-2">
            {view.uploads.map((item) => (
              <li
                key={item.id}
                className="rounded-2xl bg-surface p-3.5 ring-1 ring-inset ring-border/60"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[15px] font-semibold">
                    {item.title || item.content_type || "Upload"}
                  </span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {ITEM_STATUS[item.status] ?? "With the brand"}
                  </span>
                </div>
                {item.feedback && (
                  <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
                    “{item.feedback}”
                  </p>
                )}
              </li>
            ))}
          </ul>
        </SheetSection>
      )}

      <SheetSection title="Campaign ID">
        <div className="flex min-h-12 items-center justify-between gap-3">
          <p className="font-mono text-[15px] text-foreground/90">{view.campaignId}</p>
          <CopyButton
            label="Copy campaign ID"
            onClick={() => onCopy(view.campaignId, "Campaign ID")}
          />
        </div>
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          Use it when you contact SokoSauti about this collab.
        </p>
      </SheetSection>

      <details className="group border-t border-border/60 py-2">
        <summary
          className={cn(
            "flex min-h-11 cursor-pointer list-none items-center justify-between rounded-xl text-[15px] font-semibold [&::-webkit-details-marker]:hidden",
            FOCUS,
          )}
        >
          How you get paid
          <ChevronDown
            className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </summary>
        <div className="pb-2 pt-2">
          <HowPayoutsBody brand={view.brandMid} rail={view.rail} />
        </div>
      </details>
    </CollabSheet>
  );
}

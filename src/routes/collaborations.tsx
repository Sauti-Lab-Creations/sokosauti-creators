import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { COLLABS, CURRENT_CREATOR, type Collaboration } from "@/lib/creator-data";
import { Calendar, CheckCircle2, Clock, DollarSign, Upload, XCircle, Tag, Briefcase } from "lucide-react";

export const Route = createFileRoute("/collaborations")({
  head: () => ({
    meta: [
      { title: "Collaborations · SokoSauti Creators Hub" },
      { name: "description", content: "Manage brand briefs, set your rates, upload deliverables, and grow your portfolio." },
      { property: "og:title", content: "Collaborations · SokoSauti Creators Hub" },
      { property: "og:description", content: "Brand briefs, rates and deliverables for verified creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/collaborations" },
      { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/collaborations" },
    ],
  }),
  component: CollabsPage,
});

const statusStyle: Record<Collaboration["status"], string> = {
  Invited: "bg-primary/15 text-primary",
  Accepted: "bg-[oklch(0.55_0.22_295)]/15 text-[oklch(0.78_0.18_295)]",
  InProgress: "bg-[oklch(0.82_0.17_95)]/15 text-[oklch(0.85_0.17_95)]",
  Submitted: "bg-[oklch(0.7_0.15_220)]/15 text-[oklch(0.78_0.15_220)]",
  Approved: "bg-[oklch(0.7_0.18_150)]/15 text-[oklch(0.78_0.18_150)]",
  Paid: "bg-[oklch(0.7_0.18_150)]/20 text-[oklch(0.82_0.18_150)]",
};

function CollabCard({ collab }: { collab: Collaboration }) {
  return (
    <article className="rounded-2xl bg-surface p-4 shadow-card">
      <div className="flex items-start gap-3">
        <img src={collab.brandLogo} alt={collab.brand} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{collab.brand}</p>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${statusStyle[collab.status]}`}>
              {collab.status}
            </span>
          </div>
          <h3 className="mt-0.5 text-base font-semibold text-foreground">{collab.title}</h3>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{collab.brief}</p>

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><DollarSign className="h-3.5 w-3.5 text-primary" />${collab.budgetUsd}</span>
            <span className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{new Date(collab.deadline).toLocaleDateString()}</span>
            <span className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" />
              {collab.deliverables.map(d => `${d.count} ${d.type}`).join(" · ")}
            </span>
          </div>

          <div className="mt-3 flex gap-2">
            {collab.status === "Invited" && (
              <>
                <button className="flex-1 rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground">
                  <span className="inline-flex items-center justify-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Accept</span>
                </button>
                <button className="flex-1 rounded-full bg-surface-elevated py-2 text-xs font-semibold text-foreground">
                  <span className="inline-flex items-center justify-center gap-1"><XCircle className="h-3.5 w-3.5" />Decline</span>
                </button>
              </>
            )}
            {(collab.status === "Accepted" || collab.status === "InProgress") && (
              <button className="flex-1 rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground">
                <span className="inline-flex items-center justify-center gap-1"><Upload className="h-3.5 w-3.5" />Upload deliverable</span>
              </button>
            )}
            {collab.status === "Submitted" && (
              <span className="flex flex-1 items-center justify-center gap-1 rounded-full bg-surface-elevated py-2 text-xs font-medium text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />Awaiting brand review on SokoSauti
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function CollabsPage() {
  return (
    <AppShell title="Collaborations">
      <div className="space-y-5 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Your Collabs</h1>
          <p className="text-sm text-muted-foreground">
            Briefs come in from brands on the SokoSauti marketing platform. Accept, deliver, get paid.
          </p>
        </div>

        {/* Rate card summary */}
        <section className="rounded-2xl bg-gradient-primary p-4 text-primary-foreground shadow-glow">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider opacity-80">Your rates</p>
              <p className="font-display text-xl font-bold">Bookable on SokoSauti</p>
            </div>
            <Briefcase className="h-8 w-8 opacity-90" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-black/15 py-2">
              <p className="text-[10px] uppercase opacity-80">Photo</p>
              <p className="text-base font-bold">${CURRENT_CREATOR.ratePerPost}</p>
            </div>
            <div className="rounded-xl bg-black/15 py-2">
              <p className="text-[10px] uppercase opacity-80">Reel</p>
              <p className="text-base font-bold">${CURRENT_CREATOR.ratePerReel}</p>
            </div>
            <div className="rounded-xl bg-black/15 py-2">
              <p className="text-[10px] uppercase opacity-80">Video</p>
              <p className="text-base font-bold">${CURRENT_CREATOR.ratePerVideo}</p>
            </div>
          </div>
          <button className="mt-3 w-full rounded-full bg-black/25 py-2 text-xs font-semibold">
            Edit rates
          </button>
        </section>

        <div className="space-y-3">
          {COLLABS.map((c) => (
            <CollabCard key={c.id} collab={c} />
          ))}
        </div>

        <p className="pt-2 text-center text-xs text-muted-foreground">
          Approved deliverables flow back to the brand on SokoSauti — they handle launch & ads.
        </p>
      </div>
    </AppShell>
  );
}

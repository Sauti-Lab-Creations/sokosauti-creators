import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Crown, Lock, Briefcase, Calendar, CheckCircle2, Clock, DollarSign, Upload, XCircle, Tag, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { COLLABS, CURRENT_CREATOR, type Collaboration } from "@/lib/creator-data";
import { myProfile } from "@/lib/posts.functions";
import { setPremium } from "@/lib/creator-profile.functions";

export const Route = createFileRoute("/collaborations")({
  head: () => ({
    meta: [
      { title: "Collaborations · SokoSauti Creators Hub" },
      { name: "description", content: "Brand briefs, rates and deliverables for verified premium creators." },
      { property: "og:title", content: "Collaborations · SokoSauti Creators Hub" },
      { property: "og:description", content: "Brand briefs, rates and deliverables for verified creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/collaborations" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/collaborations" }],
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
  const { user, loading } = useSession();
  const qc = useQueryClient();
  const profileFn = useServerFn(myProfile);
  const setPremiumFn = useServerFn(setPremium);

  const { data: prof } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });

  const upgradeMut = useMutation({
    mutationFn: () => setPremiumFn({ data: { premium: true } }),
    onSuccess: () => {
      toast.success("Premium activated — Collabs unlocked");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't upgrade"),
  });

  if (loading) return <AppShell title="Collaborations"><div className="pt-10 text-center text-sm text-muted-foreground">Loading…</div></AppShell>;

  // Not signed in
  if (!user) {
    return (
      <AppShell title="Collaborations">
        <div className="space-y-5 pt-8 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground shadow-glow">
            <Lock className="h-7 w-7" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">Sign in for Collabs</h1>
            <p className="mt-2 px-6 text-sm text-muted-foreground">
              Collaborations between brands and creators are available to signed-up creators only.
            </p>
          </div>
          <Link to="/auth" className="inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground">
            Sign in / Sign up
          </Link>
        </div>
      </AppShell>
    );
  }

  // Signed in but not premium → upsell
  const isPremium = !!(prof?.profile as any)?.is_premium;
  if (!isPremium) {
    return (
      <AppShell title="Collaborations">
        <div className="space-y-5 pt-6">
          <section className="relative overflow-hidden rounded-3xl bg-gradient-primary p-6 text-primary-foreground shadow-glow">
            <Crown className="h-10 w-10" />
            <h1 className="mt-3 font-display text-2xl font-bold leading-tight">Premium unlocks brand Collabs</h1>
            <p className="mt-2 text-sm opacity-90">
              Premium creators get listed in the SokoSauti Marketplace with a verified blue tick, and receive
              brand briefs directly here.
            </p>
            <button
              onClick={() => upgradeMut.mutate()}
              disabled={upgradeMut.isPending}
              className="mt-4 inline-flex items-center gap-1 rounded-full bg-black/25 px-4 py-2 text-sm font-semibold"
            >
              <Sparkles className="h-4 w-4" />
              {upgradeMut.isPending ? "Activating…" : "Activate Premium (free preview)"}
            </button>
          </section>

          <div className="rounded-2xl bg-surface p-4 text-sm">
            <p className="font-semibold">What you get</p>
            <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
              <li>• Listed on the SokoSauti Marketplace where brands discover creators</li>
              <li>• Brand briefs land directly in your Collabs inbox</li>
              <li>• Set your own rates · accept / decline · upload deliverables</li>
              <li>• Build a transparent, measurable portfolio</li>
            </ul>
          </div>

          <p className="px-2 text-center text-[11px] text-muted-foreground">
            Bookings happen on the SokoSauti marketing platform — this hub is for creators only.
          </p>
        </div>
      </AppShell>
    );
  }

  // Premium creator → real collabs UI
  return (
    <AppShell title="Collaborations">
      <div className="space-y-5 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Your Collabs</h1>
          <p className="text-sm text-muted-foreground">
            Briefs come in from brands on the SokoSauti marketing platform. Accept, deliver, get paid.
          </p>
        </div>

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
          <button className="mt-3 w-full rounded-full bg-black/25 py-2 text-xs font-semibold">Edit rates</button>
        </section>

        <div className="space-y-3">
          {COLLABS.map((c) => <CollabCard key={c.id} collab={c} />)}
        </div>

        <p className="pt-2 text-center text-xs text-muted-foreground">
          Approved deliverables flow back to the brand on SokoSauti — they handle launch & ads.
        </p>
      </div>
    </AppShell>
  );
}

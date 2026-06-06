import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { CURRENT_CREATOR, POSTS, formatCount } from "@/lib/creator-data";
import { BadgeCheck, MapPin, Settings, TrendingUp, Users, Heart, DollarSign, Trash2, Sparkles } from "lucide-react";

export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [
      { title: "Profile · SokoSauti Creators Hub" },
      { name: "description", content: "Your creator profile — metrics, portfolio and subscription." },
    ],
  }),
  component: AccountPage,
});

function Stat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface p-3 text-center">
      <Icon className="mx-auto h-4 w-4 text-primary" />
      <p className="mt-1 font-display text-lg font-bold leading-none">{value}</p>
      <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  );
}

function AccountPage() {
  const myPosts = POSTS.filter((p) => p.creator.name.startsWith("Amara")).concat(POSTS.slice(0, 3));

  return (
    <AppShell title="Profile">
      <div className="space-y-5 pt-1">
        {/* Profile header */}
        <section className="relative overflow-hidden rounded-3xl bg-surface p-5">
          <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gradient-primary opacity-25 blur-2xl" />
          <div className="relative flex items-start gap-4">
            <div className="relative">
              <img src={CURRENT_CREATOR.avatar} alt="" className="h-20 w-20 rounded-2xl object-cover" />
              {CURRENT_CREATOR.verified && (
                <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-primary text-primary-foreground ring-4 ring-surface">
                  <BadgeCheck className="h-3.5 w-3.5" />
                </span>
              )}
            </div>
            <div className="flex-1">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="font-display text-xl font-bold leading-tight">{CURRENT_CREATOR.name}</h1>
                  <p className="text-sm text-muted-foreground">{CURRENT_CREATOR.handle}</p>
                </div>
                <button className="grid h-8 w-8 place-items-center rounded-full bg-surface-elevated text-muted-foreground">
                  <Settings className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                <MapPin className="h-3 w-3" />{CURRENT_CREATOR.location}
              </p>
            </div>
          </div>
          <p className="mt-3 text-sm text-foreground/90">{CURRENT_CREATOR.bio}</p>

          <div className="mt-4 flex flex-wrap gap-2">
            {CURRENT_CREATOR.categories.map((c) => (
              <span key={c} className="rounded-full bg-surface-elevated px-3 py-1 text-xs font-medium text-foreground">
                {c}
              </span>
            ))}
          </div>
        </section>

        {/* Subscription / tier */}
        <section className="flex items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-4">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-primary text-primary-foreground">
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="flex-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">{CURRENT_CREATOR.tierName}</p>
            <p className="text-sm text-foreground">Verified · listed on SokoSauti Marketplace</p>
          </div>
          <button className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground">
            Manage
          </button>
        </section>

        {/* Metrics */}
        <section>
          <div className="grid grid-cols-4 gap-2.5">
            <Stat icon={Users} label="Followers" value={formatCount(CURRENT_CREATOR.followers)} />
            <Stat icon={Heart} label="Engage" value={`${CURRENT_CREATOR.engagementRate}%`} />
            <Stat icon={TrendingUp} label="Posts" value={String(CURRENT_CREATOR.posts)} />
            <Stat icon={DollarSign} label="Earned" value={`$${formatCount(CURRENT_CREATOR.earningsUsd)}`} />
          </div>
        </section>

        {/* Portfolio */}
        <section>
          <div className="mb-2 flex items-end justify-between">
            <h2 className="font-display text-lg font-bold">Your portfolio</h2>
            <button className="text-xs font-semibold text-primary">Manage</button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {myPosts.slice(0, 9).map((p) => (
              <div key={p.id} className="group relative aspect-square overflow-hidden rounded-xl bg-surface">
                <img
                  src={p.image}
                  alt={p.title}
                  className="h-full w-full object-cover"
                  onContextMenu={(e) => e.preventDefault()}
                  draggable={false}
                />
                {p.collabBrand && (
                  <span className="absolute left-1 top-1 rounded-full bg-[oklch(0.55_0.22_295)] px-1.5 py-0.5 text-[8px] font-bold uppercase text-white">
                    Collab
                  </span>
                )}
                <button
                  aria-label="Delete"
                  className="absolute bottom-1 right-1 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white opacity-0 backdrop-blur-md transition group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        <p className="pt-2 text-center text-[11px] text-muted-foreground">
          Content posted here is preview-only — downloads are disabled to protect creators.
        </p>
      </div>
    </AppShell>
  );
}

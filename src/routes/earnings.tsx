import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Coins, Lock } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { listBookings, type Json } from "@/lib/collab.functions";
import { EscrowBadge, ChainTxLink, campaignCode, type Escrow } from "@/components/collab/escrow";

export const Route = createFileRoute("/earnings")({
  head: () => ({
    meta: [
      { title: "Earnings · SokoSauti Creators Hub" },
      { name: "description", content: "Track your Pi escrow balances, released payouts and on-chain settlement hashes." },
      { property: "og:title", content: "Earnings · SokoSauti Creators Hub" },
      { property: "og:description", content: "Pi escrow balances, payouts and on-chain settlement for creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/earnings" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/earnings" }],
  }),
  component: EarningsPage,
});

type Row = {
  id: string;
  brand_name?: string | null;
  end_date?: string | null;
  escrow?: Escrow | null;
};

function asBookings(j: Json): Row[] {
  if (!j || typeof j !== "object" || Array.isArray(j)) return [];
  const list = (j as Record<string, Json>).bookings;
  return Array.isArray(list) ? (list as unknown as Row[]) : [];
}

const fmt = (n: number) => `${Math.round(n * 1e7) / 1e7} π`;

function EarningsPage() {
  const { user, loading } = useSession();
  const bookingsFn = useServerFn(listBookings);
  const { data } = useQuery({
    queryKey: ["collab", "bookings", user?.id],
    queryFn: () => bookingsFn(),
    enabled: !!user,
    refetchInterval: 60_000,
  });
  const rows = asBookings(data as Json).filter((r) => r.escrow);

  if (loading) return <AppShell title="Earnings"><div className="pt-10 text-center text-sm text-muted-foreground">Loading…</div></AppShell>;

  if (!user) {
    return (
      <AppShell title="Earnings">
        <div className="space-y-5 pt-10 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground shadow-glow"><Lock className="h-7 w-7" /></span>
          <h1 className="font-display text-2xl font-bold">Sign in to see earnings</h1>
          <Link to="/auth" className="inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground">Sign in</Link>
        </div>
      </AppShell>
    );
  }

  let held = 0, released = 0, refunded = 0;
  for (const r of rows) {
    const e = r.escrow!;
    if (e.status === "funded" || e.status === "release_pending") held += e.amount_pi ?? 0;
    if (e.status === "released") released += e.creator_payout_pi ?? 0;
    if (e.status === "refunded") refunded += e.amount_pi ?? 0;
  }

  return (
    <AppShell title="Earnings">
      <div className="space-y-5 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Earnings</h1>
          <p className="text-sm text-muted-foreground">Escrow balances settled on the Pi network.</p>
        </div>

        <section className="rounded-2xl bg-gradient-primary p-4 text-primary-foreground shadow-glow">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider opacity-80">Totals</p>
            <Coins className="h-6 w-6 opacity-90" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-black/20 px-2 py-2">
              <p className="text-[10px] uppercase opacity-80">Held</p>
              <p className="text-sm font-bold">{fmt(held)}</p>
            </div>
            <div className="rounded-xl bg-black/20 px-2 py-2">
              <p className="text-[10px] uppercase opacity-80">Released</p>
              <p className="text-sm font-bold">{fmt(released)}</p>
            </div>
            <div className="rounded-xl bg-black/20 px-2 py-2">
              <p className="text-[10px] uppercase opacity-80">Refunded</p>
              <p className="text-sm font-bold">{fmt(refunded)}</p>
            </div>
          </div>
          <p className="mt-3 text-[10px] font-semibold uppercase tracking-wide opacity-80">Testnet — no real value</p>
        </section>

        {rows.length === 0 ? (
          <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted-foreground">
            No escrows yet. They appear once a brand funds a campaign.
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((r) => {
              const e = r.escrow!;
              return (
                <article key={r.id} className="rounded-2xl bg-surface p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold">{r.brand_name ?? "Brand"}</p>
                    <span className="rounded-full bg-surface-elevated px-2 py-0.5 text-[10px] font-bold uppercase">
                      {e.network ?? "testnet"}
                    </span>
                  </div>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{campaignCode(r.id)}</p>
                  <div className="mt-2"><EscrowBadge escrow={e} /></div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                    <span>Escrow {e.amount_pi == null ? "—" : fmt(e.amount_pi)}</span>
                    <span>Your payout {e.creator_payout_pi == null ? "—" : fmt(e.creator_payout_pi)}</span>
                    {e.funded_at && <span>Funded {new Date(e.funded_at).toLocaleDateString()}</span>}
                    {e.released_at && <span>Released {new Date(e.released_at).toLocaleDateString()}</span>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3">
                    <ChainTxLink label="fund" hash={e.chain_fund_tx} />
                    <ChainTxLink label="settle" hash={e.chain_settle_tx} />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}

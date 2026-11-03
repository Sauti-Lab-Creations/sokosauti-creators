import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, ShieldCheck } from "lucide-react";
import { beta50AuditLog } from "@/lib/audit.functions";
import { userFacingMessage } from "@/lib/userFacingError";

export const Route = createFileRoute("/_authenticated/admin/beta50-audit")({
  component: Beta50AuditPage,
  head: () => ({
    meta: [
      { title: "Beta-50 Audit · SokoSauti" },
      { name: "description", content: "Audit log of betacreator-50 promo redemptions." },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  errorComponent: ({ error }) => (
    <div className="p-6 text-sm text-destructive">
      {userFacingMessage(error, "Something went wrong. Reload the page to try again.")}
    </div>
  ),
  notFoundComponent: () => <div className="p-6 text-sm">Not found</div>,
});

function fmt(dt: string | null | undefined) {
  if (!dt) return "—";
  const d = new Date(dt);
  return d.toLocaleString();
}

function Beta50AuditPage() {
  const fetchAudit = useServerFn(beta50AuditLog);
  const { data, isLoading, error } = useQuery({
    queryKey: ["beta50-audit"],
    queryFn: () => fetchAudit(),
  });

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4 pb-24">
      <header className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-primary" />
        <h1 className="font-display text-xl font-bold">Beta-50 Audit Log</h1>
      </header>
      <p className="text-xs text-muted-foreground">
        Every <code className="rounded bg-surface px-1">betacreator-50</code> redemption with the
        recipient and the exact 1-year premium expiry set at claim time.
      </p>

      {isLoading && (
        <div className="flex items-center gap-2 rounded-2xl bg-surface p-4 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}

      {error && (
        <div className="rounded-2xl bg-destructive/10 p-4 text-sm text-destructive">
          {userFacingMessage(
            error,
            "We couldn't load the audit log. Reload the page to try again.",
          )}
        </div>
      )}

      {data && (
        <>
          <div className="flex gap-2 text-xs">
            <span className="rounded-full bg-primary/10 px-3 py-1 font-semibold text-primary">
              {data.total} / 50 claimed
            </span>
            <span className="rounded-full bg-surface px-3 py-1 text-muted-foreground">
              {data.remaining} slots left
            </span>
          </div>

          <div className="overflow-x-auto rounded-2xl bg-surface">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border/60 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Handle</th>
                  <th className="px-3 py-2 font-semibold">Display name</th>
                  <th className="px-3 py-2 font-semibold">Email</th>
                  <th className="px-3 py-2 font-semibold">Redeemed</th>
                  <th className="px-3 py-2 font-semibold">Expires</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => {
                  const active =
                    r.is_active && !r.cancelled_at && r.expires_at
                      ? new Date(r.expires_at) > new Date()
                      : false;
                  return (
                    <tr key={r.redemption_id} className="border-b border-border/40">
                      <td className="px-3 py-2 text-muted-foreground">{i + 1}</td>
                      <td className="px-3 py-2 font-mono">@{r.handle ?? "—"}</td>
                      <td className="px-3 py-2">{r.display_name ?? "—"}</td>
                      <td className="px-3 py-2 text-muted-foreground">{r.email ?? "—"}</td>
                      <td className="px-3 py-2">{fmt(r.redeemed_at)}</td>
                      <td className="px-3 py-2 font-semibold">{fmt(r.expires_at)}</td>
                      <td className="px-3 py-2">
                        {r.cancelled_at ? (
                          <span className="text-muted-foreground">cancelled</span>
                        ) : active ? (
                          <span className="text-primary">active</span>
                        ) : (
                          <span className="text-muted-foreground">expired</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                      No redemptions yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </main>
  );
}

import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, EyeOff, Flag, Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { listReportsForReview, reviewReport, type ReviewReport } from "@/lib/reports.functions";
import { REPORT_TARGET_LABEL } from "@/lib/reports";

// The moderators' queue for in-app reports (accounts with the admin or moderator role). The safety
// email links here with ?report=<id>. Media is blurred until the moderator chooses to look.

export const Route = createFileRoute("/_authenticated/admin/reports")({
  validateSearch: (s: Record<string, unknown>) => ({
    report: typeof s.report === "string" ? s.report : undefined,
  }),
  component: ReportsPage,
  head: () => ({
    meta: [
      { title: "Reports · SokoSauti Creators" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  errorComponent: ({ error }) => (
    <div className="p-6 text-sm text-destructive">
      {error instanceof Error ? error.message : "Something went wrong"}
    </div>
  ),
});

const ACTION_LABEL: Record<string, string> = {
  removed: "Content removed",
  suspended: "Account suspended",
  reported_to_authorities: "Reported to authorities",
  dismissed: "Dismissed",
};

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString() : "—";
}

function ReportsPage() {
  const { report: focus } = Route.useSearch();
  const [status, setStatus] = useState<"open" | "all">(focus ? "all" : "open");
  const listFn = useServerFn(listReportsForReview);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-reports", status],
    queryFn: () => listFn({ data: { status } }),
  });

  useEffect(() => {
    if (!focus || !data) return;
    document.getElementById(`report-${focus}`)?.scrollIntoView({ block: "start" });
  }, [focus, data]);

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 pb-24">
      <header className="flex items-center gap-2">
        <Flag className="h-5 w-5 text-primary" />
        <h1 className="font-display text-xl font-bold">Reports</h1>
      </header>
      <p className="text-xs text-muted-foreground">
        Child safety reports come first: review them within 24 hours. Don&apos;t download,
        screenshot or forward reported material. Our standards:{" "}
        <Link to="/child-safety" className="text-primary underline">
          /child-safety
        </Link>
        .
      </p>
      <div className="flex gap-2 text-xs">
        {(["open", "all"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`rounded-full px-3 py-1.5 font-semibold ${status === s ? "bg-primary text-primary-foreground" : "bg-surface"}`}
          >
            {s === "open" ? "Open" : "All"}
          </button>
        ))}
      </div>

      {isLoading && (
        <div className="flex items-center gap-2 rounded-2xl bg-surface p-4 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      )}
      {error && (
        <div className="rounded-2xl bg-destructive/10 p-4 text-sm text-destructive">
          {(error as Error).message}
        </div>
      )}
      {data && data.length === 0 && (
        <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted-foreground">
          {status === "open" ? "No open reports." : "No reports yet."}
        </div>
      )}
      {data?.map((r) => (
        <ReportCard key={r.id} r={r} focused={r.id === focus} />
      ))}
    </main>
  );
}

function ReportCard({ r, focused }: { r: ReviewReport; focused: boolean }) {
  const qc = useQueryClient();
  const actFn = useServerFn(reviewReport);
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [showMedia, setShowMedia] = useState(false);
  const urgent = r.reason === "child_safety";
  const removable =
    ["post", "comment", "message", "story"].includes(r.target_type) && !!r.target_id;

  const act = useMutation({
    mutationFn: (action: "remove" | "suspend" | "report_to_authorities" | "dismiss") =>
      actFn({
        data: {
          report_id: r.id,
          action,
          note: note.trim() || null,
          authority_reference: reference.trim() || null,
        },
      }),
    onSuccess: (res) => {
      toast.success(ACTION_LABEL[res.action_taken] ?? "Saved");
      setNote("");
      qc.invalidateQueries({ queryKey: ["admin-reports"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "That action failed"),
  });

  const confirmThen = (message: string, action: Parameters<typeof act.mutate>[0]) => {
    if (window.confirm(message)) act.mutate(action);
  };

  const snap = r.snapshot;
  const text: Array<[string, string]> = [];
  for (const key of ["handle", "display_name", "title", "caption", "body", "bio"]) {
    const v = snap[key];
    if (typeof v === "string" && v.trim()) text.push([key, v]);
  }
  type Message = { id: string; sender_id: string; body: string; created_at: string };
  const messages = Array.isArray(snap.messages) ? (snap.messages as unknown as Message[]) : [];

  return (
    <article
      id={`report-${r.id}`}
      className={`scroll-mt-4 space-y-3 rounded-2xl p-4 ring-1 ring-inset ${
        urgent ? "bg-destructive/[0.06] ring-destructive/40" : "bg-surface ring-border/60"
      } ${focused ? "outline outline-2 outline-primary" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {urgent && <ShieldAlert className="h-4 w-4 text-destructive" aria-hidden />}
        <span
          className={`rounded-full px-2.5 py-0.5 font-bold ${urgent ? "bg-destructive text-destructive-foreground" : "bg-surface-elevated"}`}
        >
          {r.reason_label}
        </span>
        <span className="rounded-full bg-surface-elevated px-2.5 py-0.5 font-semibold capitalize">
          {REPORT_TARGET_LABEL[r.target_type]}
        </span>
        <span className="text-muted-foreground">{when(r.created_at)}</span>
        <span
          className={`ml-auto rounded-full px-2.5 py-0.5 font-semibold ${r.status === "open" ? "bg-primary/15 text-primary" : "bg-surface-elevated text-muted-foreground"}`}
        >
          {r.status === "open" ? "Open" : (ACTION_LABEL[r.action_taken ?? ""] ?? r.status)}
        </span>
      </div>

      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Reported</dt>
        <dd>
          {r.owner ? (
            <>
              {r.owner.handle ? `@${r.owner.handle}` : r.owner.id}
              {r.owner.display_name ? ` · ${r.owner.display_name}` : ""}
              {r.owner.suspended && (
                <span className="ml-2 rounded bg-destructive/15 px-1.5 text-xs font-bold text-destructive">
                  Suspended
                </span>
              )}
            </>
          ) : (
            "—"
          )}
        </dd>
        <dt className="text-muted-foreground">Reported by</dt>
        <dd>
          {r.reporter?.handle
            ? `@${r.reporter.handle}`
            : r.reporter
              ? r.reporter.id
              : "Deleted account"}
        </dd>
        {r.details && (
          <>
            <dt className="text-muted-foreground">Their note</dt>
            <dd className="whitespace-pre-wrap">{r.details}</dd>
          </>
        )}
        {!r.notified && (
          <>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="text-xs text-muted-foreground">
              The safety email for this report was not sent.
            </dd>
          </>
        )}
      </dl>

      {(text.length > 0 || messages.length > 0) && (
        <div className="space-y-1 rounded-xl bg-background/60 p-3 text-sm">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Copy kept with the report
          </p>
          {text.map(([k, v]) => (
            <p key={k}>
              <span className="text-muted-foreground">{k}: </span>
              <span className="whitespace-pre-wrap">{v}</span>
            </p>
          ))}
          {messages.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs font-semibold">
                {messages.length} messages (newest first)
              </summary>
              <ul className="mt-2 space-y-1 text-xs">
                {messages.map((m) => (
                  <li key={m.id}>
                    <span className="text-muted-foreground">
                      {when(m.created_at)} · {m.sender_id === r.owner?.id ? "reported" : "other"}
                      :{" "}
                    </span>
                    {m.body}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {r.evidence_urls.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowMedia((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold"
          >
            {showMedia ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showMedia ? "Hide media" : `Show media (${r.evidence_urls.length})`}
          </button>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {r.evidence_urls.map((u) =>
              /\.(mp4|m4v|mov|webm)(\?|$)/i.test(u) ? (
                <video
                  key={u}
                  src={u}
                  controls={showMedia}
                  muted
                  className={`aspect-square w-full rounded-lg bg-black object-cover ${showMedia ? "" : "blur-2xl"}`}
                />
              ) : (
                <img
                  key={u}
                  src={u}
                  alt=""
                  className={`aspect-square w-full rounded-lg object-cover ${showMedia ? "" : "blur-2xl"}`}
                />
              ),
            )}
          </div>
        </div>
      )}

      {(r.admin_note || r.authority_reference || r.reviewed_at) && (
        <p className="text-xs text-muted-foreground">
          {r.reviewed_at && <>Last action {when(r.reviewed_at)}. </>}
          {r.authority_reference && <>Authority reference: {r.authority_reference}. </>}
          {r.admin_note && <>Note: {r.admin_note}</>}
        </p>
      )}

      <div className="space-y-2 border-t border-border/60 pt-3">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 2000))}
          rows={2}
          placeholder="Note for the record (optional)"
          className="w-full resize-none rounded-xl bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
        />
        <div className="flex flex-wrap gap-2">
          {removable && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() =>
                confirmThen(
                  `Remove this ${REPORT_TARGET_LABEL[r.target_type]}? It disappears for everyone.`,
                  "remove",
                )
              }
              className="rounded-xl bg-destructive px-3 py-2 text-xs font-bold text-destructive-foreground disabled:opacity-50"
            >
              Remove {REPORT_TARGET_LABEL[r.target_type]}
            </button>
          )}
          {r.owner && !r.owner.suspended && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() =>
                confirmThen(
                  "Suspend this account? It can no longer sign in, its profile is hidden, and its posts, stories and comments are removed. Files are kept as evidence.",
                  "suspend",
                )
              }
              className="rounded-xl bg-destructive/15 px-3 py-2 text-xs font-bold text-destructive disabled:opacity-50"
            >
              Suspend account
            </button>
          )}
          {r.status === "open" && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() => act.mutate("dismiss")}
              className="rounded-xl bg-surface-elevated px-3 py-2 text-xs font-bold disabled:opacity-50"
            >
              Dismiss
            </button>
          )}
        </div>
        {urgent && (
          <div className="flex gap-2">
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value.slice(0, 200))}
              placeholder="Authority report reference (DCI OB no., CyberTipline ID)"
              className="min-w-0 flex-1 rounded-xl bg-background px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/60"
            />
            <button
              type="button"
              disabled={act.isPending || !reference.trim()}
              onClick={() => act.mutate("report_to_authorities")}
              className="shrink-0 rounded-xl bg-surface-elevated px-3 py-2 text-xs font-bold disabled:opacity-50"
            >
              Record report
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

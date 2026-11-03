import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, EyeOff, Flag, Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import {
  listReportsForReview,
  reportEvidence,
  reviewReport,
  type ReviewPerson,
  type ReviewReport,
} from "@/lib/reports.functions";
import { EVIDENCE_LINK_SECONDS, REPORT_TARGET_LABEL } from "@/lib/reports";
import { userFacingMessage } from "@/lib/userFacingError";

// The moderators' queue for in-app reports (accounts with the admin or moderator role). The safety
// email links here with ?report=<id>. Evidence is shown from private copies through links that
// expire in 15 minutes, hidden until the moderator chooses to look.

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
      {userFacingMessage(error, "Something went wrong. Reload the page to try again.")}
    </div>
  ),
});

const ACTION_LABEL: Record<string, string> = {
  removed: "Content removed",
  suspended: "Account suspended",
  reported_to_authorities: "Reported to authorities",
  escalated: "Made a child safety report",
  dismissed: "Dismissed",
};

type Action = "remove" | "suspend" | "report_to_authorities" | "escalate" | "dismiss";
type Message = { id: string; sender_id: string; body: string; created_at: string };
type HistoryEntry = {
  action?: string;
  at?: string;
  note?: string;
  reference?: string;
  detail?: string;
};

function when(iso: string | null | undefined) {
  return iso ? new Date(iso).toLocaleString() : "—";
}

function who(p: { id: string; handle: string | null; display_name: string | null } | null) {
  if (!p) return "—";
  return `${p.handle ? `@${p.handle}` : p.id}${p.display_name ? ` · ${p.display_name}` : ""}`;
}

function ReportsPage() {
  const { report: focus } = Route.useSearch();
  const [status, setStatus] = useState<"open" | "all">("open");
  const listFn = useServerFn(listReportsForReview);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-reports", status, focus ?? null],
    queryFn: () => listFn({ data: { status, report: focus } }),
  });

  // Scroll to the emailed report once, not after every refresh.
  const scrolled = useRef(false);
  useEffect(() => {
    if (!focus || !data || scrolled.current) return;
    const el = document.getElementById(`report-${focus}`);
    if (el) {
      el.scrollIntoView({ block: "start" });
      scrolled.current = true;
    }
  }, [focus, data]);

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 pb-24">
      <header className="flex items-center gap-2">
        <Flag className="h-5 w-5 text-primary" />
        <h1 className="font-display text-xl font-bold">Reports</h1>
      </header>
      <p className="text-xs text-muted-foreground">
        Child safety reports come first: review them within 24 hours. For confirmed child sexual
        abuse or exploitation, remove the content, suspend the account and report it to the DCI or
        the NCMEC CyberTipline, then record the reference here. Don&apos;t download, screenshot or
        forward reported material. Our standards:{" "}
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
            {s === "open" ? "Open and recent" : "All"}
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
          {userFacingMessage(error, "We couldn't load the reports. Reload the page to try again.")}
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
  const dismissed = r.status === "dismissed";
  const removable =
    !dismissed &&
    ["post", "comment", "message", "story", "profile"].includes(r.target_type) &&
    !!r.target_id;
  const act = useMutation({
    mutationFn: (v: { action: Action; user_id?: string; message_id?: string }) =>
      actFn({
        data: {
          report_id: r.id,
          action: v.action,
          note: note.trim() || null,
          authority_reference: reference.trim() || null,
          user_id: v.user_id ?? null,
          message_id: v.message_id ?? null,
        },
      }),
    onSuccess: (res) => {
      toast.success(ACTION_LABEL[res.action_taken] ?? "Saved");
      setNote("");
      qc.invalidateQueries({ queryKey: ["admin-reports"] });
    },
    onError: (e) => toast.error(userFacingMessage(e, "That action failed. Try again.")),
  });

  const confirmThen = (message: string, v: Parameters<typeof act.mutate>[0]) => {
    if (window.confirm(message)) act.mutate(v);
  };
  const suspend = (p: ReviewPerson) =>
    confirmThen(
      `Suspend ${who(p)}? They can no longer sign in, their profile is cleared and hidden, their posts, stories and comments are removed, their files are copied as evidence and leave public storage within minutes, they leave the SokoSauti directory and their Premium billing stops.`,
      { action: "suspend", user_id: p.id },
    );

  const snap = r.snapshot;
  const text: Array<[string, string]> = [];
  for (const key of ["handle", "display_name", "title", "caption", "body", "bio"]) {
    const v = snap[key];
    if (typeof v === "string" && v.trim()) text.push([key, v]);
  }
  const kept = (snap.owner ?? null) as { email?: string; joined_at?: string } | null;
  const messages = Array.isArray(snap.messages) ? (snap.messages as unknown as Message[]) : [];
  const people = new Map(
    (Array.isArray(snap.people) ? (snap.people as unknown as ReviewPerson[]) : []).map((p) => [
      p.id,
      p,
    ]),
  );
  const history = r.history as unknown as HistoryEntry[];
  const isChat = r.target_type === "conversation";
  const removedMessages = new Set(
    history.flatMap((h) =>
      Array.from((h.detail ?? "").matchAll(/message ([0-9a-f-]{36}) removed/g), (m) => m[1]!),
    ),
  );
  const notes = Array.isArray(snap.notes)
    ? (snap.notes as unknown as Array<{ at?: string; text?: string }>)
    : [];
  const updates = Array.isArray(snap.updates) ? snap.updates.length : 0;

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
          {r.status === "open" ? "Open" : r.status === "dismissed" ? "Dismissed" : "Actioned"}
        </span>
      </div>

      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Reported</dt>
        <dd>
          {r.owner ? who(r.owner) : isChat ? "A chat (choose a member below)" : "—"}
          {r.owner?.suspended && (
            <span className="ml-2 rounded bg-destructive/15 px-1.5 text-xs font-bold text-destructive">
              Suspended
            </span>
          )}
          {kept?.email && (
            <span className="block text-xs text-muted-foreground">
              Account email {kept.email}
              {kept.joined_at ? `, joined ${when(kept.joined_at)}` : ""}
            </span>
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
        {notes.length > 0 && (
          <>
            <dt className="text-muted-foreground">Added notes</dt>
            <dd className="space-y-1">
              {notes.map((n, i) => (
                <p key={i} className="whitespace-pre-wrap">
                  <span className="text-xs text-muted-foreground">{when(n.at)}: </span>
                  {n.text}
                </p>
              ))}
            </dd>
          </>
        )}
        {updates > 0 && (
          <>
            <dt className="text-muted-foreground">Reported again</dt>
            <dd className="text-xs text-muted-foreground">
              {updates} later copies of the item are kept with the first.
            </dd>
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
            <details open={isChat}>
              <summary className="cursor-pointer text-xs font-semibold">
                {messages.length} messages (newest first)
              </summary>
              <ul className="mt-2 space-y-1.5 text-xs">
                {messages.map((m) => {
                  const sender = people.get(m.sender_id);
                  const fromReporter = m.sender_id === "reporter";
                  const gone = removedMessages.has(m.id);
                  return (
                    <li key={m.id} className="flex items-start gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="text-muted-foreground">
                          {when(m.created_at)} ·{" "}
                          {fromReporter
                            ? "reporter"
                            : sender?.handle
                              ? `@${sender.handle}`
                              : m.sender_id}
                          :{" "}
                        </span>
                        {m.body}
                      </span>
                      {isChat && gone && (
                        <span className="shrink-0 font-semibold text-muted-foreground">
                          Removed
                        </span>
                      )}
                      {isChat && !fromReporter && !gone && !dismissed && (
                        <button
                          type="button"
                          disabled={act.isPending}
                          onClick={() =>
                            confirmThen("Remove this message from the chat?", {
                              action: "remove",
                              message_id: m.id,
                            })
                          }
                          className="shrink-0 font-semibold text-destructive disabled:opacity-50"
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      )}

      {(r.evidence_count > 0 || r.evidence_not_copied > 0) && (
        <div>
          {r.evidence_count > 0 && (
            <button
              type="button"
              onClick={() => setShowMedia((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold"
            >
              {showMedia ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showMedia ? "Hide evidence" : `Show evidence (${r.evidence_count})`}
            </button>
          )}
          {r.evidence_not_copied > 0 && (
            <p className="text-xs text-destructive">
              {r.evidence_not_copied} file(s) could not be copied into evidence when reported.
            </p>
          )}
          {showMedia && r.evidence_count > 0 && (
            <EvidenceGrid reportId={r.id} count={r.evidence_count} />
          )}
        </div>
      )}
      {r.pending_count > 0 && !dismissed && (
        <p className="text-xs font-semibold text-destructive">
          {r.pending_count} file(s) still owed a takedown or an evidence copy: repeat the last
          action (Remove or Repeat suspension steps).
        </p>
      )}

      {history.length > 0 && (
        <ol className="space-y-1 border-l-2 border-border pl-3 text-xs text-muted-foreground">
          {history.map((h, i) => (
            <li key={i}>
              <span className="font-semibold text-foreground">
                {ACTION_LABEL[h.action ?? ""] ?? h.action}
              </span>{" "}
              {when(h.at)}
              {h.reference && <> · reference {h.reference}</>}
              {h.detail && <> · {h.detail}</>}
              {h.note && <> · note: {h.note}</>}
            </li>
          ))}
        </ol>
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
                  r.target_type === "profile"
                    ? "Clear this profile's photos and bio? They disappear for everyone; copies are kept as evidence."
                    : `Remove this ${REPORT_TARGET_LABEL[r.target_type]}? It and its files disappear for everyone; copies are kept as evidence.`,
                  { action: "remove" },
                )
              }
              className="rounded-xl bg-destructive px-3 py-2 text-xs font-bold text-destructive-foreground disabled:opacity-50"
            >
              {r.target_type === "profile"
                ? "Clear profile"
                : `Remove ${REPORT_TARGET_LABEL[r.target_type]}`}
            </button>
          )}
          {!dismissed && r.owner && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() =>
                r.owner!.suspended
                  ? confirmThen(
                      `Repeat the suspension steps for ${who(r.owner)}? Each step is safe to repeat: use this when the history says a step failed or left files public.`,
                      { action: "suspend", user_id: r.owner!.id },
                    )
                  : suspend(r.owner!)
              }
              className="rounded-xl bg-destructive/15 px-3 py-2 text-xs font-bold text-destructive disabled:opacity-50"
            >
              {r.owner.suspended ? "Repeat suspension steps" : "Suspend account"}
            </button>
          )}
          {isChat &&
            !dismissed &&
            r.members
              .filter((m) => m.id !== r.owner?.id)
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={act.isPending}
                  onClick={() =>
                    m.suspended
                      ? confirmThen(
                          `Repeat the suspension steps for ${who(m)}? Each step is safe to repeat: use this when the history says a step failed or left files public.`,
                          { action: "suspend", user_id: m.id },
                        )
                      : suspend(m)
                  }
                  className="rounded-xl bg-destructive/15 px-3 py-2 text-xs font-bold text-destructive disabled:opacity-50"
                >
                  {m.suspended ? "Repeat suspension steps for " : "Suspend "}
                  {m.handle ? `@${m.handle}` : "member"}
                </button>
              ))}
          {!urgent && r.status === "open" && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() =>
                confirmThen(
                  "Treat this as a child safety report? It moves to the top of the queue.",
                  { action: "escalate" },
                )
              }
              className="rounded-xl bg-surface-elevated px-3 py-2 text-xs font-bold disabled:opacity-50"
            >
              Make child safety report
            </button>
          )}
          {/* Once content came down its copies may be the only ones left: the server refuses too. */}
          {r.status === "open" && !r.takedown_started && !r.owner?.suspended && (
            <button
              type="button"
              disabled={act.isPending}
              onClick={() =>
                confirmThen(
                  "Dismiss this report? It closes, and its evidence copies are deleted.",
                  { action: "dismiss" },
                )
              }
              className="rounded-xl bg-surface-elevated px-3 py-2 text-xs font-bold disabled:opacity-50"
            >
              Dismiss
            </button>
          )}
        </div>
        <div className={`flex gap-2 ${dismissed ? "hidden" : ""}`}>
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value.slice(0, 200))}
            placeholder="Authority report reference (DCI OB no., CyberTipline ID)"
            className="min-w-0 flex-1 rounded-xl bg-background px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/60"
          />
          <button
            type="button"
            disabled={act.isPending || !reference.trim()}
            onClick={() => act.mutate({ action: "report_to_authorities" })}
            className="shrink-0 rounded-xl bg-surface-elevated px-3 py-2 text-xs font-bold disabled:opacity-50"
          >
            Record report
          </button>
        </div>
      </div>
    </article>
  );
}

/** Renew links this long after they were signed, a minute before they expire. */
const RENEW_AFTER_MS = (EVIDENCE_LINK_SECONDS - 60) * 1000;

/**
 * A report's evidence, from signed links fetched when the moderator opens it. Media are keyed by
 * position, not by link, so new links never remount them. Links are renewed only when one fails
 * near the end of its life (a playing video then resumes where it was); a file that fails on a
 * fresh link is one the browser can't show (HEIC, HEVC), and gets an "Open file" button instead
 * of another fetch, which renews the link first when it is old.
 */
function EvidenceGrid({ reportId, count }: { reportId: string; count: number }) {
  const evidenceFn = useServerFn(reportEvidence);
  const evidence = useQuery({
    queryKey: ["admin-report-evidence", reportId, count],
    queryFn: () => evidenceFn({ data: { report_id: reportId } }),
    staleTime: RENEW_AFTER_MS,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const [broken, setBroken] = useState<ReadonlySet<number>>(new Set());
  const stale = () => Date.now() - evidence.dataUpdatedAt >= RENEW_AFTER_MS;
  const failed = (i: number) => {
    if (stale()) {
      if (!evidence.isFetching) void evidence.refetch();
      return;
    }
    setBroken((b) => new Set(b).add(i));
  };
  const openFile = async (i: number, link: string) => {
    if (!stale()) {
      window.open(link, "_blank", "noopener,noreferrer");
      return;
    }
    // Opened now, while the click still counts (a popup blocker), and pointed at the new link.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const fresh = (await evidence.refetch()).data?.[i];
    if (tab && fresh) tab.location.href = fresh;
    else tab?.close();
  };

  if (evidence.isLoading) {
    return <Loader2 className="mt-2 h-4 w-4 animate-spin text-muted-foreground" />;
  }
  if (evidence.isError || (evidence.data && evidence.data.length === 0)) {
    return (
      <p className="mt-2 text-xs text-destructive">
        Couldn&apos;t load the evidence links.{" "}
        <button
          type="button"
          className="font-semibold underline"
          onClick={() => evidence.refetch()}
        >
          Try again
        </button>
      </p>
    );
  }
  // Each file shows whole in its square (contain, never cut): a moderator judges the file, not its
  // middle, and nothing in this app cuts a post's media (AGENTS.md "Media frames: never cut").
  return (
    <div className="mt-2 grid grid-cols-3 gap-2">
      {(evidence.data ?? []).map((u, i) =>
        broken.has(i) ? (
          <button
            key={i}
            type="button"
            onClick={() => void openFile(i, u)}
            className="grid aspect-square w-full place-items-center rounded-lg bg-surface-elevated p-2 text-center text-xs font-semibold underline"
          >
            Can&apos;t preview this file. Open file
          </button>
        ) : /\.(mp4|m4v|mov|webm)(\?|$)/i.test(u) ? (
          <EvidenceVideo key={i} src={u} onFail={() => failed(i)} />
        ) : (
          <img
            key={i}
            src={u}
            alt=""
            onError={() => failed(i)}
            className="aspect-square w-full rounded-lg bg-black object-contain"
          />
        ),
      )}
    </div>
  );
}

/** An evidence video that, given a renewed link, carries on from where it was. */
function EvidenceVideo({ src, onFail }: { src: string; onFail: () => void }) {
  const at = useRef({ time: 0, playing: false });
  return (
    <video
      src={src}
      controls
      muted
      preload="metadata"
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        // A new link resets the video to 0 (and pauses it) before its metadata loads: that
        // update is skipped, so the last real position and play state are kept.
        if (v.readyState >= 1) at.current = { time: v.currentTime, playing: !v.paused };
      }}
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        const { time, playing } = at.current;
        if (time > 0) v.currentTime = time;
        if (playing) void v.play().catch(() => {});
      }}
      onError={onFail}
      className="aspect-square w-full rounded-lg bg-black object-contain"
    />
  );
}

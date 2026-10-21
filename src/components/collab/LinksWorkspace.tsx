// Post-links workspace: creators paste live Instagram / TikTok / Story URLs.
// Server-side rules live in src/lib/collab.functions.ts (https only, host match, no duplicates).
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Link2, Loader2, X, CheckCircle2 } from "lucide-react";
import { listLinks, submitLink, type Json } from "@/lib/collab.functions";
import { campaignCode } from "@/components/collab/escrow";

type Platform = "instagram" | "tiktok" | "story";
// The relay sends each submitted link as { id, url, status, submitted_at }.
type SubmittedLink = { id?: string; url: string; status?: string; submitted_at?: string };
type LinkRow = { platform: Platform; required: number; submitted: number; urls: Array<SubmittedLink | string>; remaining: number };

/** A submitted link as a plain URL string, whichever shape it arrived in. */
export function linkUrl(u: SubmittedLink | string): string {
  return typeof u === "string" ? u : String(u?.url ?? "");
}

function asLinks(j: Json): LinkRow[] {
  if (Array.isArray(j)) return j as unknown as LinkRow[];
  if (j && typeof j === "object") {
    const l = (j as Record<string, Json>).links;
    if (Array.isArray(l)) return l as unknown as LinkRow[];
  }
  return [];
}

const LABEL: Record<Platform, string> = { instagram: "Instagram", tiktok: "TikTok", story: "Story" };

export function LinksWorkspace({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const listFn = useServerFn(listLinks);
  const submitFn = useServerFn(submitLink);
  const [drafts, setDrafts] = useState<Partial<Record<Platform, string>>>({});

  const { data, isLoading } = useQuery({
    queryKey: ["collab", "links", bookingId],
    queryFn: () => listFn({ data: { booking_id: bookingId } }),
  });
  const rows = asLinks(data as Json);

  const m = useMutation({
    mutationFn: async (v: { platform: Platform; url: string }) =>
      submitFn({ data: { booking_id: bookingId, platform: v.platform, url: v.url } }),
    onSuccess: (_r, v) => {
      setDrafts((d) => ({ ...d, [v.platform]: "" }));
      qc.invalidateQueries({ queryKey: ["collab", "links", bookingId] });
      qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
      toast.success("Link submitted.");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-0 pt-4 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-b-3xl bg-background p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Post links</h2>
          <button onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-4 font-mono text-[10px] text-muted-foreground">{campaignCode(bookingId)}</p>

        {isLoading ? (
          <div className="py-8 text-center text-sm text-muted-foreground">Loading…</div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl bg-surface p-4 text-center text-sm text-muted-foreground">
            This campaign requires no post links.
          </div>
        ) : (
          <div className="space-y-4">
            {rows.map((r) => (
              <div key={r.platform} className="rounded-2xl bg-surface p-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold">{LABEL[r.platform]}</p>
                  <span className="text-[11px] text-muted-foreground">
                    {r.submitted} of {r.required} submitted
                  </span>
                </div>
                {r.urls?.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {r.urls.map((u, i) => (
                      <li key={(typeof u === "string" ? u : u.id) ?? `${linkUrl(u)}:${i}`} className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-[oklch(0.82_0.18_150)]" />
                        <span className="truncate">{linkUrl(u)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {r.remaining > 0 && (
                  <div className="mt-2 flex gap-2">
                    <input
                      value={drafts[r.platform] ?? ""}
                      onChange={(e) => setDrafts((d) => ({ ...d, [r.platform]: e.target.value }))}
                      placeholder={r.platform === "tiktok" ? "https://www.tiktok.com/@you/video/…" : "https://www.instagram.com/p/…"}
                      inputMode="url"
                      className="flex-1 rounded-xl bg-surface-elevated px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                    />
                    <button
                      onClick={() => m.mutate({ platform: r.platform, url: (drafts[r.platform] ?? "").trim() })}
                      disabled={m.isPending || !(drafts[r.platform] ?? "").trim()}
                      className="rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                    >
                      {m.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

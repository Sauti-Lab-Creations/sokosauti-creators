import { useQueries } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listLinks, type Json } from "@/lib/collab.functions";
import { bookingSignals, linkTargetsTotal, type Booking } from "@/lib/collab/model";
import { linkSummary } from "@/lib/collab/stage";
import type { LinksState } from "@/lib/collab/view";

const LINK_PHASES = ["ready", "awaiting_review", "action_needed"];

/**
 * Post-link progress for the collabs that need links and are still in flight
 * (typically 0–3), plus the collab open in the detail sheet. It shares the
 * LinksWorkspace query key and function, so a link submitted there updates
 * the card here. It never polls.
 */
export function useCollabLinks(
  bookings: readonly Booking[],
  openId: string | null,
): Map<string, LinksState> {
  const listFn = useServerFn(listLinks);
  const ids = bookings
    .filter(
      (b) =>
        linkTargetsTotal(b) > 0 &&
        (b.id === openId || LINK_PHASES.includes(bookingSignals(b).phase)),
    )
    .map((b) => b.id);
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["collab", "links", id],
      queryFn: () => listFn({ data: { booking_id: id } }),
      staleTime: 60_000,
    })),
  });
  const out = new Map<string, LinksState>();
  ids.forEach((id, i) => {
    const r = results[i];
    if (!r || r.data === undefined) {
      out.set(id, r?.isError ? { status: "error" } : { status: "loading" });
      return;
    }
    const progress = linkSummary(r.data as Json);
    out.set(id, progress ? { status: "ready", progress } : { status: "error" });
  });
  return out;
}

// Brand work in the launcher (spec S1-b): the bookings a Premium creator still owes posts on, with
// uploads open, soonest end date first, at most two. It reads the Collabs page's bookings query
// (prefetched when + is pressed) and never waits for it: the section appears, fading in, once the
// data is in the cache, and the sheet grows upward so the tiles under the thumb never move. A tap
// opens the picker filtered to what the booking takes; the composer then opens in collab mode.
import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { EYEBROW, FOCUS, PRESS } from "@/components/collab/ui";
import { listBookings, type Json } from "@/lib/collab.functions";
import { asBookings } from "@/lib/collab/model";
import { cn } from "@/lib/utils";
import { brandOf, collabItem, collabLauncherA11y, collabLauncherMeta } from "./collabLabels";
import { t } from "./copy";
import { BRAND_WORK_STALE_MS, brandWork, brandWorkKey } from "./flowShell";
import { STATE_LAYER, ripple } from "./shellUi";
import type { CollabContext, CreateMe } from "./types";

export function BrandWorkList({
  me,
  lowTier,
  onPick,
  onSeeAll,
}: {
  me: CreateMe;
  lowTier: boolean;
  onPick: (collab: CollabContext) => void;
  /** "See all in Collabs": more than two bookings are owed. */
  onSeeAll: () => void;
}) {
  const bookingsFn = useServerFn(listBookings);
  const query = useQuery({
    queryKey: brandWorkKey(me.id),
    queryFn: () => bookingsFn(),
    enabled: me.isPremium,
    staleTime: BRAND_WORK_STALE_MS,
  });
  const data = query.data;
  const work = useMemo(
    () => (data === undefined ? null : brandWork(asBookings(data as Json))),
    [data],
  );
  if (!work || work.items.length === 0) return null;

  return (
    <section
      aria-labelledby="create-brand-work"
      className={cn("mb-4", !lowTier && "animate-in fade-in-0 duration-150")}
    >
      <h3 id="create-brand-work" className={cn(EYEBROW, "flex h-6 items-center")}>
        {t("launcher.brand.eyebrow")}
      </h3>
      <ul className="mt-2 space-y-2">
        {work.items.map((w) => (
          <li key={w.booking.id}>
            <button
              type="button"
              aria-label={collabLauncherA11y(w.collab, w.type, w.left, w.count)}
              onPointerDown={(e) => ripple(e, lowTier)}
              onClick={() => onPick(w.collab)}
              className={cn(
                PRESS,
                FOCUS,
                "group relative flex h-16 w-full items-center gap-3 overflow-hidden rounded-xl bg-surface-elevated px-3 text-left",
              )}
            >
              <span aria-hidden="true" className={STATE_LAYER} />
              <span
                aria-hidden="true"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-primary/14 font-display text-[17px] font-semibold text-primary"
              >
                {monogram(brandOf(w.collab))}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold leading-5">
                  {collabItem(w.collab, w.type)}
                </span>
                <span className="block truncate text-[13px] leading-[18px] text-muted-foreground tabular-nums">
                  {collabLauncherMeta(w.collab, w.left, w.count)}
                </span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {work.more ? (
        <button
          type="button"
          onClick={onSeeAll}
          className={cn(
            FOCUS,
            "group relative -ml-2 mt-1 inline-flex min-h-10 items-center rounded-lg px-2 text-[14px] font-semibold leading-5 text-primary",
            // 40 px tall on screen, 48 px to the touch.
            "before:absolute before:inset-x-0 before:-inset-y-1 before:content-['']",
          )}
        >
          <span aria-hidden className={STATE_LAYER} />
          {t("launcher.brand.more")}
        </button>
      ) : null}
    </section>
  );
}

/** The brand's first letter, for the monogram tile. */
function monogram(brand: string): string {
  return ([...brand.trim()][0] ?? "").toUpperCase();
}

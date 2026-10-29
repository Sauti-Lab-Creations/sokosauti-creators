// The rate nudge under JustPosted (spec S16-a item 4, R15): a Premium creator whose rate for the
// kind just posted isn't set is told brands can book them for it, with a link to set it on Collabs.
// The rates come from the relay rate card (the Collabs screen's own query), and the nudge shows at
// most once a week per kind (localStorage, read and written inside try/catch by persist.ts).
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { FOCUS } from "@/components/collab/ui";
import type { PostKind } from "@/components/create/types";
import { useSession } from "@/hooks/use-session";
import type { Json } from "@/lib/collab.shared";
import { getRateCard } from "@/lib/collab.functions";
import { asRateRow } from "@/lib/collab/model";
import { markNudgeShown, nudgeDue } from "@/lib/create/persist";
import { rateNudgeShown, rateNudgeText } from "@/lib/upload/labels";
import { cn } from "@/lib/utils";
import { t } from "./copy";

export type RateNudgeProps = {
  /** The kind that just went live. */
  kind: PostKind;
  /** Only Premium creators have a rate card. */
  isPremium: boolean;
};

export function RateNudge({ kind, isPremium }: RateNudgeProps) {
  const { user } = useSession();
  const rateFn = useServerFn(getRateCard);
  // Read once: marking it shown below must not hide it again while it is on screen.
  const [due] = useState(() => nudgeDue(kind));
  const { data } = useQuery({
    queryKey: ["collab", "rates", user?.id],
    queryFn: () => rateFn(),
    enabled: !!user && isPremium && due,
  });
  const rates = data === undefined ? null : asRateRow(data as Json);
  const show = rateNudgeShown({ isPremium, kind, rates, due });

  useEffect(() => {
    if (show) markNudgeShown(kind);
  }, [show, kind]);

  if (!show) return null;
  return (
    <div className="flex min-h-14 items-center gap-3 rounded-lg bg-surface py-2 pl-4 pr-1.5 ring-1 ring-inset ring-hairline">
      <p className="min-w-0 flex-1 text-[13px] leading-[18px] text-foreground">
        {rateNudgeText(kind)}
      </p>
      <Link
        to="/collaborations"
        className={cn(
          "inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-[15px] font-semibold text-primary",
          FOCUS,
        )}
      >
        {t("nudge.cta")}
      </Link>
    </div>
  );
}
